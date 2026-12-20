(function (root) {
  const localeCodes = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'fr', 'es'];

  const text = (zhCN, zhTW, en, ja, ko, de, fr, es) => ({
    'zh-CN': zhCN,
    'zh-TW': zhTW,
    en,
    ja,
    ko,
    de,
    fr,
    es
  });

  const presets = [
    {
      id: 'local_ics', category: 'personal_data', status: 'available', configMode: 'local_folder',
      name: text('本机日历', '本機日曆', 'Local calendar', 'ローカルカレンダー', '로컬 캘린더', 'Lokaler Kalender', 'Calendrier local', 'Calendario local'),
      description: text('连接包含 ICS 文件的文件夹，分析日程、地点和时间冲突。', '連接包含 ICS 檔案的資料夾，分析日程、地點和時間衝突。', 'Connect a folder of ICS files to analyze events, locations, and time conflicts.', 'ICS ファイルのフォルダーを接続し、予定、場所、時間の競合を分析します。', 'ICS 파일 폴더를 연결해 일정, 장소, 시간 충돌을 분석합니다.', 'Verbindet einen Ordner mit ICS-Dateien und analysiert Termine, Orte und Zeitkonflikte.', 'Connectez un dossier de fichiers ICS pour analyser les événements, lieux et conflits horaires.', 'Conecta una carpeta de archivos ICS para analizar eventos, lugares y conflictos horarios.')
    },
    {
      id: 'local_eml', category: 'personal_data', status: 'available', configMode: 'local_folder',
      name: text('本机邮件', '本機郵件', 'Local email', 'ローカルメール', '로컬 이메일', 'Lokale E-Mail', 'E-mail local', 'Correo local'),
      description: text('连接包含 EML 文件的文件夹，提取主题、发件人、待办和截止要求。', '連接包含 EML 檔案的資料夾，提取主旨、寄件者、待辦和截止要求。', 'Connect a folder of EML files to extract subjects, senders, actions, and deadlines.', 'EML ファイルのフォルダーを接続し、件名、送信者、対応事項、期限を抽出します。', 'EML 파일 폴더를 연결해 제목, 발신자, 할 일, 마감일을 추출합니다.', 'Verbindet einen Ordner mit EML-Dateien und extrahiert Betreff, Absender, Aufgaben und Fristen.', 'Connectez un dossier de fichiers EML pour extraire objets, expéditeurs, actions et échéances.', 'Conecta una carpeta de archivos EML para extraer asuntos, remitentes, tareas y plazos.')
    },
    {
      id: 'feishu', category: 'china_collaboration', status: 'authentication_ready', configMode: 'app_credentials',
      name: text('飞书', '飛書', 'Feishu', 'Feishu', 'Feishu', 'Feishu', 'Feishu', 'Feishu'),
      description: text('配置企业应用，先验证身份，再逐步同步消息、日历和文档。', '設定企業應用，先驗證身分，再逐步同步訊息、日曆和文件。', 'Configure an enterprise app, verify access, then sync messages, calendars, and documents.', '企業アプリを設定して認証し、メッセージ、カレンダー、文書を段階的に同期します。', '기업 앱을 구성하고 인증한 뒤 메시지, 캘린더, 문서를 단계적으로 동기화합니다.', 'Unternehmens-App konfigurieren, Zugriff prüfen und danach Nachrichten, Kalender und Dokumente synchronisieren.', 'Configurez une application d’entreprise, vérifiez l’accès, puis synchronisez messages, calendriers et documents.', 'Configura una aplicación empresarial, verifica el acceso y sincroniza mensajes, calendarios y documentos.')
    },
    {
      id: 'wecom', category: 'china_collaboration', status: 'authentication_ready', configMode: 'app_credentials',
      name: text('企业微信', '企業微信', 'WeCom', 'WeCom', 'WeCom', 'WeCom', 'WeCom', 'WeCom'),
      description: text('配置企业 ID 和应用密钥，验证官方接口后接入通讯录与消息。', '設定企業 ID 和應用密鑰，驗證官方介面後接入通訊錄與訊息。', 'Configure the enterprise ID and app secret, then connect contacts and messages through official APIs.', '企業 ID とアプリシークレットを設定し、公式 API で連絡先とメッセージを接続します。', '기업 ID와 앱 시크릿을 설정하고 공식 API로 연락처와 메시지를 연결합니다.', 'Unternehmens-ID und App-Secret konfigurieren, danach Kontakte und Nachrichten über offizielle APIs anbinden.', 'Configurez l’ID d’entreprise et le secret, puis connectez contacts et messages via les API officielles.', 'Configura el ID empresarial y el secreto, y conecta contactos y mensajes mediante las API oficiales.')
    },
    {
      id: 'personal_wechat', category: 'china_collaboration', status: 'limited', configMode: 'user_controlled',
      name: text('个人微信', '個人微信', 'Personal WeChat', '個人 WeChat', '개인 WeChat', 'Persönliches WeChat', 'WeChat personnel', 'WeChat personal'),
      description: text('仅支持用户主动导入、分享或可接管且有回执的桌面操作，不使用非官方接口。', '僅支援使用者主動匯入、分享或可接管且有回執的桌面操作，不使用非官方介面。', 'Uses user-initiated imports, shares, or controllable desktop actions with receipts. No unofficial APIs.', 'ユーザー主導の取り込み、共有、または結果確認可能なデスクトップ操作のみを使用し、非公式 API は使用しません。', '사용자 주도 가져오기, 공유 또는 결과 확인 가능한 데스크톱 작업만 사용하며 비공식 API는 사용하지 않습니다.', 'Nur benutzerinitiierte Importe, Freigaben oder kontrollierbare Desktop-Aktionen mit Rückmeldung. Keine inoffiziellen APIs.', 'Uniquement les imports, partages ou actions de bureau contrôlables initiés par l’utilisateur. Aucune API non officielle.', 'Solo importaciones, comparticiones o acciones de escritorio controlables iniciadas por el usuario. Sin API no oficiales.')
    },
    {
      id: 'google_workspace', category: 'global_productivity', status: 'planned', configMode: 'oauth',
      name: text('Google Workspace', 'Google Workspace', 'Google Workspace', 'Google Workspace', 'Google Workspace', 'Google Workspace', 'Google Workspace', 'Google Workspace'),
      description: text('统一授权 Gmail、Google Calendar 和后续文档能力。', '統一授權 Gmail、Google Calendar 和後續文件能力。', 'Authorize Gmail, Google Calendar, and future document capabilities from one account.', '1 つのアカウントで Gmail、Google Calendar、将来の文書機能を認証します。', '하나의 계정으로 Gmail, Google Calendar 및 향후 문서 기능을 인증합니다.', 'Gmail, Google Calendar und künftige Dokumentfunktionen über ein Konto autorisieren.', 'Autorisez Gmail, Google Calendar et les futures fonctions documentaires avec un seul compte.', 'Autoriza Gmail, Google Calendar y futuras funciones de documentos con una sola cuenta.')
    },
    {
      id: 'gmail', category: 'global_productivity', status: 'planned', configMode: 'oauth',
      name: text('Gmail', 'Gmail', 'Gmail', 'Gmail', 'Gmail', 'Gmail', 'Gmail', 'Gmail'),
      description: text('只读同步邮件线程、标签、时间和原文链接，提取承诺与待办。', '唯讀同步郵件執行緒、標籤、時間和原文連結，提取承諾與待辦。', 'Read email threads, labels, timestamps, and source links to extract commitments and actions.', 'メールスレッド、ラベル、時刻、原文リンクを読み取り、約束と対応事項を抽出します。', '메일 스레드, 라벨, 시간, 원문 링크를 읽어 약속과 할 일을 추출합니다.', 'E-Mail-Threads, Labels, Zeiten und Quelllinks lesen, um Zusagen und Aufgaben zu extrahieren.', 'Lisez fils, libellés, horaires et liens source pour extraire engagements et actions.', 'Lee hilos, etiquetas, horas y enlaces de origen para extraer compromisos y tareas.')
    },
    {
      id: 'google_calendar', category: 'global_productivity', status: 'planned', configMode: 'oauth',
      name: text('Google 日历', 'Google 日曆', 'Google Calendar', 'Google カレンダー', 'Google 캘린더', 'Google Kalender', 'Google Agenda', 'Google Calendar'),
      description: text('只读同步日历事件、改期、取消和时区，发现冲突。', '唯讀同步日曆事件、改期、取消和時區，發現衝突。', 'Read events, reschedules, cancellations, and time zones to detect conflicts.', '予定、変更、キャンセル、タイムゾーンを読み取り、競合を検出します。', '일정, 변경, 취소, 시간대를 읽어 충돌을 감지합니다.', 'Termine, Änderungen, Absagen und Zeitzonen lesen, um Konflikte zu erkennen.', 'Lisez événements, reports, annulations et fuseaux horaires pour détecter les conflits.', 'Lee eventos, cambios, cancelaciones y zonas horarias para detectar conflictos.')
    },
    {
      id: 'slack', category: 'global_collaboration', status: 'authentication_ready', configMode: 'app_credentials',
      name: text('Slack', 'Slack', 'Slack', 'Slack', 'Slack', 'Slack', 'Slack', 'Slack'),
      description: text('配置令牌并验证工作区，后续按授权频道同步消息和线程。', '設定權杖並驗證工作區，後續按授權頻道同步訊息和執行緒。', 'Configure a token and verify the workspace, then sync authorized channels and threads.', 'トークンでワークスペースを確認し、許可されたチャンネルとスレッドを同期します。', '토큰으로 워크스페이스를 확인하고 승인된 채널과 스레드를 동기화합니다.', 'Token konfigurieren und Workspace prüfen, danach autorisierte Kanäle und Threads synchronisieren.', 'Configurez un jeton et vérifiez l’espace de travail, puis synchronisez canaux et fils autorisés.', 'Configura un token y verifica el espacio, luego sincroniza canales e hilos autorizados.')
    },
    {
      id: 'microsoft_365', category: 'global_productivity', status: 'planned', configMode: 'oauth',
      name: text('Microsoft 365', 'Microsoft 365', 'Microsoft 365', 'Microsoft 365', 'Microsoft 365', 'Microsoft 365', 'Microsoft 365', 'Microsoft 365'),
      description: text('统一授权 Outlook、日历、Teams 和后续文档能力。', '統一授權 Outlook、日曆、Teams 和後續文件能力。', 'Authorize Outlook, Calendar, Teams, and future document capabilities from one account.', '1 つのアカウントで Outlook、予定表、Teams、将来の文書機能を認証します。', '하나의 계정으로 Outlook, 일정, Teams 및 향후 문서 기능을 인증합니다.', 'Outlook, Kalender, Teams und künftige Dokumentfunktionen über ein Konto autorisieren.', 'Autorisez Outlook, Calendrier, Teams et les futures fonctions documentaires avec un seul compte.', 'Autoriza Outlook, Calendario, Teams y futuras funciones de documentos con una sola cuenta.')
    },
    {
      id: 'outlook', category: 'global_productivity', status: 'planned', configMode: 'oauth',
      name: text('Outlook', 'Outlook', 'Outlook', 'Outlook', 'Outlook', 'Outlook', 'Outlook', 'Outlook'),
      description: text('只读同步邮件、会话、日期和原文链接，提取待办和承诺。', '唯讀同步郵件、會話、日期和原文連結，提取待辦和承諾。', 'Read mail, conversations, dates, and source links to extract actions and commitments.', 'メール、会話、日付、原文リンクを読み取り、対応事項と約束を抽出します。', '메일, 대화, 날짜, 원문 링크를 읽어 할 일과 약속을 추출합니다.', 'E-Mails, Unterhaltungen, Daten und Quelllinks lesen, um Aufgaben und Zusagen zu extrahieren.', 'Lisez courriels, conversations, dates et liens source pour extraire actions et engagements.', 'Lee correos, conversaciones, fechas y enlaces de origen para extraer tareas y compromisos.')
    },
    {
      id: 'microsoft_teams', category: 'global_collaboration', status: 'planned', configMode: 'oauth',
      name: text('Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams', 'Microsoft Teams'),
      description: text('按最小权限读取团队、频道、聊天和会议回执。', '按最小權限讀取團隊、頻道、聊天和會議回執。', 'Read teams, channels, chats, and meeting receipts with minimum permissions.', '最小権限でチーム、チャンネル、チャット、会議結果を読み取ります。', '최소 권한으로 팀, 채널, 채팅, 회의 결과를 읽습니다.', 'Teams, Kanäle, Chats und Besprechungsbelege mit minimalen Rechten lesen.', 'Lisez équipes, canaux, discussions et reçus de réunion avec des droits minimaux.', 'Lee equipos, canales, chats y comprobantes de reuniones con permisos mínimos.')
    },
    {
      // 2026-12-18 接线真实只读同步：官方 Search API，用户把页面共享给内部集成后
      // 可同步（internal integration token 直连，免费无付费门槛，哲学⑪真实能力）。
      id: 'notion', category: 'global_documents', status: 'authentication_ready', configMode: 'app_credentials',
      name: text('Notion', 'Notion', 'Notion', 'Notion', 'Notion', 'Notion', 'Notion', 'Notion'),
      description: text('只读取用户明确共享的页面和数据库，保留页面来源与版本。', '唯讀取使用者明確分享的頁面和資料庫，保留頁面來源與版本。', 'Read only explicitly shared pages and databases while preserving source links and versions.', '明示的に共有されたページとデータベースのみを読み、リンクと版を保持します。', '명시적으로 공유된 페이지와 데이터베이스만 읽고 링크와 버전을 보존합니다.', 'Nur ausdrücklich freigegebene Seiten und Datenbanken lesen, inklusive Quelllinks und Versionen.', 'Lisez uniquement les pages et bases explicitement partagées, avec liens source et versions.', 'Lee solo páginas y bases compartidas explícitamente, conservando enlaces y versiones.')
    },
    {
      id: 'zoom', category: 'global_meetings', status: 'planned', configMode: 'oauth',
      name: text('Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom'),
      description: text('读取会议安排、参会信息和可用回执，形成准备清单与会后待办。', '讀取會議安排、參會資訊和可用回執，形成準備清單與會後待辦。', 'Read meeting schedules, participation data, and receipts to prepare briefs and follow-up actions.', '会議予定、参加情報、結果を読み、準備事項とフォローアップを作成します。', '회의 일정, 참석 정보, 결과를 읽어 준비 목록과 후속 할 일을 만듭니다.', 'Besprechungspläne, Teilnahmedaten und Belege lesen, um Vorbereitung und Nachbereitung zu erstellen.', 'Lisez calendriers, participation et reçus pour préparer les réunions et les suivis.', 'Lee horarios, participación y comprobantes para preparar reuniones y seguimientos.')
    },
    // 全球生态扩展第二批（2026-12-18，全球主流生态的公开目录清单）。
    // 与国产生态扩展同口径：本版均无执行路径，统一 planned 如实标注「正在接入」；
    // 说明卡不画假步骤（哲学⑪）。
    {
      id: 'figma', category: 'global_collaboration', status: 'planned', configMode: 'oauth',
      name: text('Figma', 'Figma', 'Figma', 'Figma', 'Figma', 'Figma', 'Figma', 'Figma'),
      description: text('只读同步设计稿与评论，把设计决定和后续待办整理成资料。', '唯讀同步設計稿與評論，把設計決定和後續待辦整理成資料。', 'Read design files and comments to organize design decisions and follow-up actions.', 'デザインファイルとコメントを読み取り、決定事項とタスクを整理します。', '디자인 파일과 댓글을 읽어 결정 사항과 후속 할 일을 정리합니다.', 'Designdateien und Kommentare lesen, um Designentscheidungen und Aufgaben zu ordnen.', 'Lisez fichiers de design et commentaires pour organiser décisions et actions à suivre.', 'Lee archivos de diseño y comentarios para organizar decisiones y tareas de seguimiento.')
    },
    {
      id: 'todoist', category: 'global_productivity', status: 'authentication_ready', configMode: 'app_credentials',
      name: text('Todoist', 'Todoist', 'Todoist', 'Todoist', 'Todoist', 'Todoist', 'Todoist', 'Todoist'),
      description: text('同步任务与截止日期（先只读），把收到的承诺落到可核对的待办。', '同步任務與截止日期（先唯讀），把收到的承諾落到可核對的待辦。', 'Sync tasks and due dates (read-only first) to turn received commitments into trackable actions.', 'タスクと期限を同期し（最初は読み取り専用）、受けた約束を追跡可能なタスクにします。', '작업과 마감일을 동기화하고(우선 읽기 전용) 받은 약속을 확인 가능한 할 일로 만듭니다.', 'Aufgaben und Fristen synchronisieren (zunächst nur lesend) und Zusagen in überprüfbare Aufgaben überführen.', 'Synchronisez tâches et échéances (lecture seule d’abord) pour rendre les engagements traçables.', 'Sincroniza tareas y plazos (solo lectura primero) para hacer seguibles los compromisos recibidos.')
    },
    {
      id: 'linear', category: 'global_collaboration', status: 'authentication_ready', configMode: 'app_credentials',
      name: text('Linear', 'Linear', 'Linear', 'Linear', 'Linear', 'Linear', 'Linear', 'Linear'),
      description: text('只读同步事项与项目进展，把团队承诺整理成可追踪的事项。', '唯讀同步事項與專案進展，把團隊承諾整理成可追蹤的事項。', 'Read issues and project progress to turn team commitments into trackable items.', '課題とプロジェクトの進捗を読み取り、チームの約束を追跡可能な項目にします。', '이슈와 프로젝트 진행 상황을 읽어 팀의 약속을 추적 가능한 항목으로 정리합니다.', 'Issues und Projektfortschritt lesen, um Team-Zusagen in nachverfolgbare Punkte zu ordnen.', 'Lisez tickets et avancement des projets pour suivre les engagements de l’équipe.', 'Lee incidencias y avances de proyectos para convertir compromisos del equipo en elementos rastreables.')
    },
    {
      id: 'dropbox', category: 'global_documents', status: 'planned', configMode: 'oauth',
      name: text('Dropbox', 'Dropbox', 'Dropbox', 'Dropbox', 'Dropbox', 'Dropbox', 'Dropbox', 'Dropbox'),
      description: text('只读同步你明确授权的文件，保留来源链接，整理成资料与证据。', '唯讀同步你明確授權的檔案，保留來源連結，整理成資料與證據。', 'Read files you explicitly authorize, keep source links, and organize them into notes and evidence.', '明示的に承認したファイルのみを読み、リンクを保持して資料と証拠に整理します。', '명시적으로 승인한 파일만 읽고 원본 링크를 보존해 자료와 증거로 정리합니다.', 'Nur ausdrücklich freigegebene Dateien lesen, Quelllinks behalten und in Notizen und Nachweise ordnen.', 'Lisez les fichiers explicitement autorisés, conservez les liens source et organisez-les en notes et preuves.', 'Lee archivos autorizados explícitamente, conserva enlaces de origen y los organiza en notas y evidencias.')
    },
    // 国产生态扩展（2026-12-18，依据 国内主流办公协作生态的公开目录清单）。
    // 本版均无执行路径，统一 planned 如实标注「正在接入」；说明卡不画假步骤（哲学⑪）。
    {
      id: 'dingtalk', category: 'china_collaboration', status: 'planned', configMode: 'oauth',
      name: text('钉钉', '釘釘', 'DingTalk', 'DingTalk', 'DingTalk', 'DingTalk', 'DingTalk', 'DingTalk'),
      description: text('按组织授权接入审批、日程与消息；组织授权需管理员开通，开通后回来重新连接即完成。', '按組織授權接入審批、日程與訊息；組織授權需管理員開通，開通後回來重新連接即完成。', 'Connect approvals, calendars, and messages with org-level authorization; an admin must enable access first, then reconnect.', '組織単位の認可で承認、カレンダー、メッセージを接続します。管理者の有効化が必要で、有効後に再接続します。', '조직 단위 승인으로 결재, 일정, 메시지를 연결합니다. 관리자가 허용한 뒤 다시 연결하세요.', 'Genehmigungen, Kalender und Nachrichten mit Organisationsautorisierung anbinden; Freigabe durch einen Administrator erforderlich, danach neu verbinden.', 'Connectez approbations, agendas et messages avec une autorisation organisationnelle ; un administrateur doit d’abord l’activer, puis reconnectez-vous.', 'Conecta aprobaciones, calendarios y mensajes con autorización organizativa; un administrador debe habilitarla primero y luego reconectar.')
    },
    {
      id: 'tencent_docs', category: 'china_collaboration', status: 'planned', configMode: 'oauth',
      name: text('腾讯文档', '騰訊文檔', 'Tencent Docs', 'Tencent ドキュメント', 'Tencent 문서', 'Tencent Docs', 'Tencent Docs', 'Tencent Docs'),
      description: text('只读同步你明确授权的文档，保留原文链接，整理成资料与待办。', '唯讀同步你明確授權的文檔，保留原文連結，整理成資料與待辦。', 'Read documents you explicitly authorize, keep source links, and organize them into notes and actions.', '明示的に承認した文書のみを読み、原文リンクを保持して資料とタスクに整理します。', '명시적으로 승인한 문서만 읽고 원문 링크를 보존해 자료와 할 일로 정리합니다.', 'Nur ausdrücklich freigegebene Dokumente lesen, Quelllinks behalten und in Notizen und Aufgaben ordnen.', 'Lisez les documents explicitement autorisés, conservez les liens source et organisez-les en notes et actions.', 'Lee documentos autorizados explícitamente, conserva enlaces de origen y los organiza en notas y tareas.')
    },
    {
      id: 'wps_docs', category: 'china_collaboration', status: 'planned', configMode: 'oauth',
      name: text('金山文档（WPS）', '金山文檔（WPS）', 'WPS Docs', 'WPS ドキュメント', 'WPS 문서', 'WPS Docs', 'Documents WPS', 'Documentos WPS'),
      description: text('只读同步你明确授权的文档与表格，保留版本与来源链接。', '唯讀同步你明確授權的文檔與表格，保留版本與來源連結。', 'Read spreadsheets and documents you explicitly authorize, preserving versions and source links.', '明示的に承認した文書と表を読み、版と原文リンクを保持します。', '명시적으로 승인한 문서와 표를 읽고 버전과 원문 링크를 보존합니다.', 'Nur ausdrücklich freigegebene Dokumente und Tabellen lesen, mit Versionen und Quelllinks.', 'Lisez documents et tableurs explicitement autorisés, en conservant versions et liens source.', 'Lee documentos y hojas de cálculo autorizados explícitamente, conservando versiones y enlaces de origen.')
    },
    {
      id: 'tencent_meeting', category: 'china_collaboration', status: 'planned', configMode: 'oauth',
      name: text('腾讯会议', '騰訊會議', 'Tencent Meeting', 'Tencent Meeting', 'Tencent Meeting', 'Tencent Meeting', 'Tencent Meeting', 'Tencent Meeting'),
      description: text('读取会议安排与参会信息，形成会前准备清单与会后待办。', '讀取會議安排與參會資訊，形成會前準備清單與會後待辦。', 'Read meeting schedules and participation details to prepare briefs and follow-up actions.', '会議予定と参加情報を読み、会前の準備リストと会後のタスクを作成します。', '회의 일정과 참석 정보를 읽어 회의 전 준비 목록과 회의 후 할 일을 만듭니다.', 'Besprechungspläne und Teilnahmedaten lesen, um Vorbereitung und Nachbereitung zu erstellen.', 'Lisez agendas et participation pour préparer les réunions et les suivis.', 'Lee horarios y datos de participación para preparar reuniones y seguimientos.')
    },
    {
      id: 'ticktick', category: 'china_collaboration', status: 'planned', configMode: 'oauth',
      name: text('滴答清单', '滴答清單', 'TickTick', 'TickTick', 'TickTick', 'TickTick', 'TickTick', 'TickTick'),
      description: text('同步任务与提醒（先只读），把收到的承诺收进今天页。', '同步任務與提醒（先唯讀），把收到的承諾收進今天頁。', 'Sync tasks and reminders (read-only first) and bring received commitments into Today.', 'タスクとリマインダーを同期し（最初は読み取り専用）、受けた約束を今日ページに取り込みます。', '작업과 알림을 동기화하고(우선 읽기 전용) 받은 약속을 오늘 페이지로 가져옵니다.', 'Aufgaben und Erinnerungen synchronisieren (zunächst nur lesend) und Zusagen in die Heute-Ansicht bringen.', 'Synchronisez tâches et rappels (lecture seule d’abord) et apportez les engagements reçus dans Aujourd’hui.', 'Sincroniza tareas y recordatorios (solo lectura primero) y lleva los compromisos recibidos a Hoy.')
    },
    {
      id: 'netease_mail', category: 'china_collaboration', status: 'planned', configMode: 'app_credentials',
      name: text('网易邮箱', '網易郵箱', 'NetEase Mail', 'NetEase メール', 'NetEase 메일', 'NetEase Mail', 'NetEase Mail', 'NetEase Mail'),
      description: text('用 IMAP 授权码只读同步邮件，提取主题、待办与截止要求。', '用 IMAP 授權碼唯讀同步郵件，提取主旨、待辦與截止要求。', 'Read mail via an IMAP auth code to extract subjects, actions, and deadlines.', 'IMAP 認証コードでメールを読み取り、件名、タスク、期限を抽出します。', 'IMAP 인증 코드로 메일을 읽어 제목, 할 일, 마감일을 추출합니다.', 'E-Mails per IMAP-Autorisierungscode lesen, um Betreff, Aufgaben und Fristen zu extrahieren.', 'Lisez les e-mails via un code d’autorisation IMAP pour extraire objets, actions et échéances.', 'Lee el correo con un código de autorización IMAP para extraer asuntos, tareas y plazos.')
    },
    {
      id: 'qq_mail', category: 'china_collaboration', status: 'planned', configMode: 'app_credentials',
      name: text('QQ 邮箱', 'QQ 郵箱', 'QQ Mail', 'QQ メール', 'QQ 메일', 'QQ Mail', 'QQ Mail', 'QQ Mail'),
      description: text('用 IMAP 授权码只读同步邮件，提取承诺与待办，原文可回溯。', '用 IMAP 授權碼唯讀同步郵件，提取承諾與待辦，原文可回溯。', 'Read mail via an IMAP auth code to extract commitments and actions, with traceable sources.', 'IMAP 認証コードでメールを読み取り、約束とタスクを抽出し原文をたどれます。', 'IMAP 인증 코드로 메일을 읽어 약속과 할 일을 추출하고 원문을 확인할 수 있습니다.', 'E-Mails per IMAP-Autorisierungscode lesen, um Zusagen und Aufgaben mit nachvollziehbaren Quellen zu extrahieren.', 'Lisez les e-mails via un code d’autorisation IMAP pour extraire engagements et actions, sources traçables.', 'Lee el correo con un código de autorización IMAP para extraer compromisos y tareas, con fuentes rastreables.')
    }
  ];

  function normalizeLocale(locale) {
    if (localeCodes.includes(locale)) return locale;
    const language = String(locale || '').toLowerCase().split('-')[0];
    return localeCodes.find(code => code.toLowerCase().split('-')[0] === language) || 'zh-CN';
  }

  function localize(preset, locale) {
    const code = normalizeLocale(locale);
    return {
      id: preset.id,
      category: preset.category,
      status: preset.status,
      configMode: preset.configMode,
      name: preset.name[code] || preset.name['zh-CN'],
      description: preset.description[code] || preset.description['zh-CN']
    };
  }

  const api = {
    localeCodes: Object.freeze(localeCodes.slice()),
    presets: Object.freeze(presets),
    normalizeLocale,
    list(locale) { return presets.map(preset => localize(preset, locale)); },
    get(id, locale) {
      const preset = presets.find(item => item.id === id);
      return preset ? localize(preset, locale) : null;
    }
  };

  root.CopernicusConnectorPresets = Object.freeze(api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
