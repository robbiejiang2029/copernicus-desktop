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
      id: 'notion', category: 'global_documents', status: 'planned', configMode: 'oauth',
      name: text('Notion', 'Notion', 'Notion', 'Notion', 'Notion', 'Notion', 'Notion', 'Notion'),
      description: text('只读取用户明确共享的页面和数据库，保留页面来源与版本。', '唯讀取使用者明確分享的頁面和資料庫，保留頁面來源與版本。', 'Read only explicitly shared pages and databases while preserving source links and versions.', '明示的に共有されたページとデータベースのみを読み、リンクと版を保持します。', '명시적으로 공유된 페이지와 데이터베이스만 읽고 링크와 버전을 보존합니다.', 'Nur ausdrücklich freigegebene Seiten und Datenbanken lesen, inklusive Quelllinks und Versionen.', 'Lisez uniquement les pages et bases explicitement partagées, avec liens source et versions.', 'Lee solo páginas y bases compartidas explícitamente, conservando enlaces y versiones.')
    },
    {
      id: 'zoom', category: 'global_meetings', status: 'planned', configMode: 'oauth',
      name: text('Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom', 'Zoom'),
      description: text('读取会议安排、参会信息和可用回执，形成准备清单与会后待办。', '讀取會議安排、參會資訊和可用回執，形成準備清單與會後待辦。', 'Read meeting schedules, participation data, and receipts to prepare briefs and follow-up actions.', '会議予定、参加情報、結果を読み、準備事項とフォローアップを作成します。', '회의 일정, 참석 정보, 결과를 읽어 준비 목록과 후속 할 일을 만듭니다.', 'Besprechungspläne, Teilnahmedaten und Belege lesen, um Vorbereitung und Nachbereitung zu erstellen.', 'Lisez calendriers, participation et reçus pour préparer les réunions et les suivis.', 'Lee horarios, participación y comprobantes para preparar reuniones y seguimientos.')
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
