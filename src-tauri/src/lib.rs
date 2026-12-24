pub mod autoscan;
pub mod block5_memory;
pub mod block6_orca;
pub mod block8;
pub mod brain;
pub mod channel_ontology;
pub mod cloud_presets;
pub mod competitor_p0;
pub mod connection;
pub mod daemon;
pub mod deep_links;
pub mod disk_cleaner;
pub mod document_parser;
pub mod employees;
pub mod external_links;
pub mod mobile_sync;
pub mod multi_agent;
pub mod nightly;
pub mod ollama_install;
pub mod ontology_port;
pub mod permissions;
pub mod privacy;
pub mod router;
pub mod semantic;
pub mod store;
pub mod task_plan;
pub mod update_rollout;
pub mod updater;
pub mod version_gate;
pub mod video_verify;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconEvent},
    Manager, RunEvent, WindowEvent,
};

/// 只有托盘菜单「退出」才允许进程真正退出（第三轮实机 P1-C：
/// 窗口消失且进程静默退出、无崩溃记录）。其余 ExitRequested 一律拦下，
/// 把主窗口唤回，绝不静默消失。
static EXPLICIT_QUIT: AtomicBool = AtomicBool::new(false);

/// 更新安装是用户明确点的正常退出：Windows 上 download_and_install 会退出
/// 本进程跑安装器、Mac 替换后要重启。若不放行，ExitRequested 拦截会把
/// 窗口唤回、exe 被占，更新装不上（检查更新终态欠账的可能根因之一）。
pub(crate) fn allow_explicit_quit() {
    EXPLICIT_QUIT.store(true, Ordering::SeqCst);
}

/// 更新下载/安装失败时收回放行，恢复防静默消失拦截。
pub(crate) fn clear_explicit_quit() {
    EXPLICIT_QUIT.store(false, Ordering::SeqCst);
}

pub(crate) fn log_window_event(message: &str) {
    eprintln!("[window] {message}");
    let path = std::env::temp_dir().join("copernicus-window.log");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        use std::io::Write;
        let _ = writeln!(file, "{} {message}", chrono::Utc::now().to_rfc3339());
    }
}

#[cfg(target_os = "macos")]
use tauri::ActivationPolicy;

pub fn run() {
    // 静默退出留痕：panic 写日志文件，下轮实机可定位，不再无据可查。
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log_window_event(&format!("panic: {info}"));
        default_hook(info);
    }));
    let app = tauri::Builder::default()
        // 单实例锁（Issue #17）：重复双击快捷方式只唤起已有窗口，
        // 不再多开进程同时写同一 SQLite 数据库。必须最先注册。
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            daemon::activate_shell(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // tauri-plugin-store removed: settings stored in SQLite
        .on_window_event(|window, event| {
            // P1 主窗口静默消失：点 X 只收进托盘，不销毁窗口对象，
            // 否则托盘/二次启动无窗口可唤。彻底退出走托盘菜单「退出」。
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                // hide 失败不能谎报已收托盘：窗口还露着，用户以为关了。
                match window.hide() {
                    Ok(()) => log_window_event(&format!(
                        "close requested on {}, hidden to tray",
                        window.label()
                    )),
                    Err(e) => log_window_event(&format!(
                        "close requested on {}, hide failed: {e}",
                        window.label()
                    )),
                }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();

            // Init daemon state
            let d = daemon::Daemon::new(&handle);
            // 派活无终态修复：清扫上次退出遗留的 running 任务。
            block8::sweep_orphan_running_tasks(&d.db.lock().unwrap());
            // 审批超时默认拒绝：软件没开着期间到期的，启动第一件事清扫
            // 落为「没答应，不做了」，审批箱汇总告知，绝不默认同意。
            daemon::sweep_expired_approvals(&d.db.lock().unwrap(), &chrono::Utc::now());
            app.manage(d);
            // 运行期间每分钟清扫过期审批。
            daemon::spawn_approval_timeout_sweep(handle.clone());

            // 启动后自动补跑增量语义索引（延迟 45s 给本机 AI 自动唤醒留时间；
            // 无待索引文档时静默退出，Embedding 不可用时如实发事件）。
            semantic::spawn_semantic_autobuild(handle.clone(), 45);
            // 启动后对已授权目录静默增量重扫（延迟 60s；automatic 闸门照常生效）。
            daemon::spawn_scheduled_rescan(handle.clone(), 60, false);
            // 文件变更监控：监听已授权目录，变更后走同一条增量重扫链路。
            daemon::spawn_fs_watcher(handle.clone(), 90);
            // 夜间整理监控：安静时段 + 系统空闲时自动优化本体（建议制），休眠唤醒后补跑。
            nightly::spawn_nightly_monitor(handle.clone());

            // Both pages invoke daemon commands as soon as they load.
            for window in &handle.config().app.windows {
                tauri::WebviewWindowBuilder::from_config(&handle, window)?.build()?;
            }

            #[cfg(target_os = "macos")]
            app.set_activation_policy(ActivationPolicy::Regular);

            // Load persisted shell mode (default: Panel so main window shows on launch)
            let saved_mode =
                store::get_string(&handle, "shellMode").unwrap_or_else(|| "panel".to_string());
            let mode = crate::ShellMode::from_str(&saved_mode);
            {
                let daemon = handle.state::<daemon::Daemon>();
                *daemon.mode.lock().unwrap() = mode.clone();
            }
            // Always show main window on first launch.
            // 首次启动 show 失败原被 .ok() 吞掉：进程在、窗口不见，
            // 与 P1-C 静默消失同症且 window.log 无一行可查。失败留痕，
            // 窗口对象缺失直接走 ensure 重建，绝不静默启动成无窗口进程。
            match app.get_webview_window("main") {
                Some(w) => {
                    if let Err(e) = w.show() {
                        log_window_event(&format!("initial main window show failed: {e}"));
                    }
                    if let Err(e) = w.set_focus() {
                        log_window_event(&format!("initial main window set_focus failed: {e}"));
                    }
                    match w.is_visible() {
                        Ok(true) => {
                            log_window_event("initial main window shown (visible verified)")
                        }
                        Ok(false) => log_window_event(
                            "initial main window show returned but still not visible",
                        ),
                        Err(e) => {
                            log_window_event(&format!("initial main window is_visible failed: {e}"))
                        }
                    }
                }
                None => {
                    log_window_event("initial main window missing after setup, recreating");
                    daemon::ensure_main_window(&handle);
                }
            }

            // Tray：创建失败绝不静默（第五轮托盘图标时有时无、唤回未测成，
            // 无日志无从定性）。失败写 window.log，下轮证据包可直接定位。
            if app.tray_by_id("main").is_none() {
                log_window_event("tray icon missing: tray_by_id(main) is None");
            }
            if let Some(tray) = app.tray_by_id("main") {
                if let Err(e) = tray.set_tooltip(Some("Copernicus")) {
                    log_window_event(&format!("tray set_tooltip failed: {e}"));
                }
                let h = handle.clone();
                tray.on_tray_icon_event(move |_, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        daemon::activate_shell(&h);
                    }
                });
                if let Err(e) = tray.set_visible(true) {
                    log_window_event(&format!("tray set_visible failed: {e}"));
                }
                match (
                    MenuItem::with_id(app, "show", "打开 Copernicus", true, None::<&str>),
                    MenuItem::with_id(app, "quit", "退出", true, None::<&str>),
                ) {
                    (Ok(show), Ok(quit)) => match Menu::with_items(app, &[&show, &quit]) {
                        Ok(menu) => {
                            if let Err(e) = tray.set_menu(Some(menu)) {
                                log_window_event(&format!("tray set_menu failed: {e}"));
                            }
                        }
                        Err(e) => log_window_event(&format!("tray menu build failed: {e}")),
                    },
                    (Err(e), _) | (_, Err(e)) => {
                        log_window_event(&format!("tray menu item failed: {e}"))
                    }
                }
                tray.on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => daemon::activate_shell(app),
                    "quit" => {
                        EXPLICIT_QUIT.store(true, Ordering::SeqCst);
                        app.exit(0);
                    }
                    _ => {}
                });
            }

            // 窗口看门狗：主窗口对象意外缺失时自动重建（P1 静默消失兜底）。
            {
                let h = handle.clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    if h.get_webview_window("main").is_none() {
                        let hh = h.clone();
                        if let Err(e) =
                            h.run_on_main_thread(move || daemon::ensure_main_window(&hh))
                        {
                            log_window_event(&format!(
                                "window watchdog run_on_main_thread failed: {e}"
                            ));
                        }
                    }
                });
            }

            // Global shortcut: Alt+Shift+Space
            let hs = handle.clone();
            use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
            let shortcut = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::Space);
            if let Err(error) =
                app.global_shortcut()
                    .on_shortcut(shortcut, move |_app, _sc, event| {
                        if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                            daemon::toggle_spotlight(&hs);
                        }
                    })
            {
                log_window_event(&format!(
                    "global shortcut Alt+Shift+Space unavailable, use tray instead: {error}"
                ));
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            daemon::cmd_submit_intent,
            daemon::cmd_get_state,
            daemon::cmd_get_usage_metrics,
            daemon::cmd_get_onboarding_dismissed,
            daemon::cmd_set_onboarding_dismissed,
            daemon::cmd_get_tasks,
            daemon::cmd_get_task_result,
            daemon::cmd_get_task_detail,
            daemon::cmd_set_task_goal,
            daemon::cmd_record_task_verification,
            daemon::cmd_attach_task_artifact,
            daemon::cmd_pause_task,
            daemon::cmd_resume_task,
            daemon::cmd_stop_task,
            daemon::cmd_takeover_task,
            daemon::cmd_bind_task_device,
            daemon::cmd_delete_task,
            daemon::cmd_get_pending_approvals,
            daemon::cmd_get_audit_logs,
            daemon::cmd_resolve_approval,
            daemon::cmd_get_timed_out_approvals,
            daemon::cmd_reapply_approval,
            daemon::cmd_request_action,
            daemon::cmd_register_cli_adapter,
            daemon::cmd_list_cli_adapters,
            daemon::cmd_set_cli_adapter_enabled,
            daemon::cmd_execute_cli_adapter,
            daemon::cmd_run_agent_task,
            daemon::cmd_pick_code_project,
            daemon::cmd_inspect_code_project,
            daemon::cmd_get_shell_mode,
            daemon::cmd_set_shell_mode,
            daemon::cmd_set_work_mode,
            daemon::cmd_list_deferred_updates,
            daemon::cmd_ack_deferred_updates,
            daemon::cmd_preview_privacy,
            daemon::cmd_create_secretary_draft,
            daemon::cmd_list_secretary_drafts,
            daemon::cmd_review_secretary_draft,
            daemon::cmd_list_secretary_draft_reviews,
            block8::cmd_send_secretary_draft,
            daemon::cmd_connector_insights,
            daemon::cmd_assistant_mail_brief,
            daemon::cmd_list_connector_configs,
            daemon::cmd_save_connector_config,
            daemon::cmd_test_connector_config,
            daemon::cmd_mark_connector_synced,
            daemon::cmd_delete_connector_config,
            daemon::cmd_set_agent_budget,
            daemon::cmd_list_channel_configs,
            daemon::cmd_save_channel_config,
            daemon::cmd_test_channel_config,
            daemon::cmd_delete_channel_config,
            daemon::cmd_get_channel_disconnect_scope,
            daemon::cmd_list_connection_objects,
            daemon::cmd_list_devices,
            daemon::cmd_remove_device,
            daemon::cmd_list_agent_objects,
            daemon::cmd_detect_installed_agents,
            daemon::cmd_open_agent_client,
            daemon::cmd_set_cli_adapter_tier,
            daemon::cmd_revoke_cli_adapter,
            daemon::cmd_list_permission_capabilities,
            daemon::cmd_set_permission_grant,
            daemon::cmd_open_system_settings,
            daemon::cmd_open_ollama_download,
            daemon::cmd_open_connector_console,
            ollama_install::cmd_install_ollama_cli,
            daemon::cmd_get_channel_sync_summary,
            daemon::cmd_sync_channel_data,
            daemon::cmd_get_morning_report,
            daemon::cmd_chat,
            daemon::cmd_stop_current_chat,
            daemon::cmd_clear_chat,
            daemon::cmd_get_messages,
            daemon::cmd_export_writing_draft,
            daemon::cmd_list_legacy_messages,
            daemon::cmd_index_directory,
            daemon::cmd_pause_index,
            daemon::cmd_list_indexed_roots,
            daemon::cmd_list_index_scan_progress,
            daemon::cmd_list_index_scan_results,
            daemon::cmd_list_index_source_coverage,
            daemon::cmd_list_index_scan_failures,
            daemon::cmd_list_index_scan_skipped,
            daemon::cmd_index_status,
            daemon::cmd_get_storage_status,
            daemon::cmd_cleanup_stale_semantic_cache,
            daemon::cmd_remove_indexed_root,
            daemon::cmd_backup_database,
            daemon::cmd_restore_database,
            daemon::cmd_pick_index_directory,
            daemon::cmd_pick_database_backup_destination,
            daemon::cmd_pick_database_restore_source,
            router::cmd_test_local_model,
            router::cmd_wake_local_model,
            router::cmd_test_local_model_chat,
            router::cmd_set_local_model_config,
            router::cmd_get_local_model_config,
            router::cmd_list_providers,
            router::cmd_list_remote_models,
            multi_agent::cmd_save_smart_agent,
            multi_agent::cmd_delete_smart_agent,
            multi_agent::cmd_list_smart_agents,
            multi_agent::cmd_start_group_chat,
            multi_agent::cmd_list_group_chats,
            multi_agent::cmd_get_group_chat,
            multi_agent::cmd_set_group_member_status,
            multi_agent::cmd_group_chat_round,
            multi_agent::cmd_end_group_chat,
            multi_agent::cmd_post_group_user_message,
            multi_agent::cmd_remove_group_member,
            multi_agent::cmd_add_group_member,
            multi_agent::cmd_confirm_group_facts,
            channel_ontology::cmd_list_channel_pending_items,
            channel_ontology::cmd_confirm_channel_facts,
            channel_ontology::cmd_list_channel_conflicts,
            channel_ontology::cmd_resolve_channel_conflict,
            nightly::cmd_dismiss_nightly_kind,
            nightly::cmd_list_dismissed_nightly_kinds,
            nightly::cmd_restore_nightly_kind,
            daemon::cmd_snooze_morning_report,
            daemon::cmd_is_morning_report_snoozed,
            daemon::cmd_submit_morning_correction,
            daemon::cmd_list_morning_corrections,
            router::cmd_unload_local_model,
            daemon::cmd_vacuum_database,
            disk_cleaner::cmd_cleaner_scan,
            disk_cleaner::cmd_list_cleaner_candidates,
            disk_cleaner::cmd_cleaner_quarantine,
            disk_cleaner::cmd_cleaner_purge,
            disk_cleaner::cmd_cleaner_restore,
            disk_cleaner::cmd_list_cleaner_history,
            disk_cleaner::cmd_cleaner_status,
            disk_cleaner::cmd_cleaner_reclaim_expired,
            disk_cleaner::cmd_cleaner_outcome_summary,
            disk_cleaner::cmd_list_cleaner_outcome_items,
            autoscan::cmd_connector_autoscan,
            router::cmd_cloud_profile,
            brain::cmd_search_ontology,
            brain::cmd_search_document_text,
            semantic::cmd_build_semantic_index,
            semantic::cmd_semantic_search,
            updater::cmd_get_app_version,
            updater::cmd_check_update,
            updater::cmd_install_update,
            version_gate::cmd_get_version_gate,
            cloud_presets::cmd_fetch_cloud_presets,
            video_verify::cmd_verify_video,
            external_links::cmd_open_external_link,
            external_links::cmd_list_external_link_protocols,
            external_links::cmd_revoke_external_link_protocol,
            external_links::cmd_reset_external_link_protocols,
            deep_links::cmd_handle_deep_link,
            deep_links::cmd_start_channel_oauth,
            deep_links::cmd_get_channel_oauth_status,
            deep_links::cmd_cancel_channel_oauth,
            daemon::cmd_get_day_carryover,
            nightly::cmd_get_nightly_status,
            nightly::cmd_set_nightly_config,
            nightly::cmd_run_nightly_now,
            nightly::cmd_list_nightly_suggestions,
            nightly::cmd_resolve_nightly_suggestion,
            nightly::cmd_undo_nightly_stale_evidence,
            brain::cmd_list_ontology,
            brain::cmd_save_project_progress,
            brain::cmd_project_progress,
            brain::cmd_review_ontology_node,
            brain::cmd_correct_ontology_node,
            brain::cmd_correct_ontology_prop,
            brain::cmd_merge_ontology_node,
            brain::cmd_undo_ontology_merge,
            brain::cmd_list_ontology_edges,
            block5_memory::cmd_update_ontology_memory,
            block5_memory::cmd_delete_ontology_memory,
            block6_orca::cmd_get_approval_inbox,
            block6_orca::cmd_ensure_task_workspace,
            block6_orca::cmd_annotate_task,
            block6_orca::cmd_list_task_annotations,
            block6_orca::cmd_get_quota_gauge,
            block6_orca::cmd_create_pairing_code,
            block6_orca::cmd_revoke_pairing_code,
            block6_orca::cmd_get_pairing_status,
            brain::cmd_get_ontology_relation_evidence,
            brain::cmd_confirm_ontology_relation,
            brain::cmd_get_ontology_evidence,
            brain::cmd_share_ontology_node,
            brain::cmd_list_ontology_space_grants,
            brain::cmd_revoke_ontology_space_grant,
            brain::cmd_reject_ontology_node,
            brain::cmd_list_ontology_rejections,
            brain::cmd_undo_ontology_rejection,
            brain::cmd_ontology_stats,
            brain::cmd_export_ontology,
            brain::cmd_import_ontology,
            ontology_port::cmd_pick_ontology_export_destination,
            ontology_port::cmd_pick_ontology_import_source,
            ontology_port::cmd_list_profession_templates,
            ontology_port::cmd_apply_profession_template,
            competitor_p0::cmd_list_memory_freshness,
            competitor_p0::cmd_confirm_memory_fresh,
            competitor_p0::cmd_pick_memory_import_source,
            competitor_p0::cmd_import_external_memory_preview,
            competitor_p0::cmd_list_pending_memory_imports,
            competitor_p0::cmd_resolve_pending_memory,
            competitor_p0::cmd_list_access_grants,
            competitor_p0::cmd_create_access_grant,
            competitor_p0::cmd_revoke_access_grant,
            competitor_p0::cmd_check_access_grant,
            competitor_p0::cmd_ontology_export_summary,
            competitor_p0::cmd_preview_ontology_import,
            competitor_p0::cmd_import_ontology_with_undo,
            competitor_p0::cmd_get_ontology_import_snapshot,
            competitor_p0::cmd_undo_last_ontology_import,
            competitor_p0::cmd_delete_ontology_import_snapshot,
            mobile_sync::cmd_preview_mobile_bundle,
            mobile_sync::cmd_import_mobile_bundle,
            mobile_sync::cmd_export_mobile_share_bundle,
            mobile_sync::cmd_list_mobile_items,
            mobile_sync::cmd_pick_mobile_bundle_source,
            mobile_sync::cmd_pick_mobile_bundle_destination,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    app.run(|app_handle, event| match event {
        RunEvent::ExitRequested { api, .. } => {
            if EXPLICIT_QUIT.load(Ordering::SeqCst) {
                log_window_event("explicit quit, exiting");
            } else {
                // 窗口全关/被销毁触发的退出：拦下并唤回主窗口。
                log_window_event("exit requested without explicit quit, prevented");
                api.prevent_exit();
                daemon::ensure_main_window(app_handle);
            }
        }
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if label == "main" && !EXPLICIT_QUIT.load(Ordering::SeqCst) => {
            log_window_event("main window destroyed, recreating");
            daemon::ensure_main_window(app_handle);
        }
        _ => {}
    });
}

// ── Shell mode ───────────────────────────────────────────────────────────────

#[derive(Clone, serde::Serialize, serde::Deserialize, Default, PartialEq)]
pub enum ShellMode {
    #[default]
    Spotlight,
    Panel,
    Fullscreen,
}

impl ShellMode {
    pub fn from_str(s: &str) -> Self {
        match s {
            "panel" => ShellMode::Panel,
            "fullscreen" => ShellMode::Fullscreen,
            _ => ShellMode::Spotlight,
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            ShellMode::Panel => "panel",
            ShellMode::Fullscreen => "fullscreen",
            ShellMode::Spotlight => "spotlight",
        }
    }
}
