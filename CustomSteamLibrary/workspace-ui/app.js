// The child has a separate WebView origin. Localize only presentation slots;
// never rewrite model values, paths, game names or Steam requests.
const libraryEnglish = typeof location !== 'undefined' && new URLSearchParams(location.search).get('lang') === 'en';
const libraryJapanese = typeof location !== 'undefined' && new URLSearchParams(location.search).get('lang') === 'ja';
const libraryLabels = libraryJapanese ? {
  "YeMan自定义游戏库 / 管理": "YeMan 個別ライブラリ／管理",
  "单独加入": "個別追加",
  "暂无候选名称，请修改名称后再次自动识别。": "候補なし。名称を変更して再検索してください。",
  "搜索结果已失效": "検索結果期限切れ",
  "正在获取候选图片": "候補画像取得中",
  "搜索完成后可直接选择素材": "検索後に素材を選択できます",
  "搜索失败，可返回后改用“指定图片”": "検索失敗。戻って画像指定を選択できます",
  "图片不可用": "画像使用不可",
  "图片候选不可用": "候補画像なし",
  "预览失败，仍可点击下载原图": "表示失敗。原画取得は可能です",
  "预览加载失败，请再按一次“动态壁纸”重试": "表示失敗。動画壁紙を再選択してください",
  "正在查询非 Steam 素材…": "非 Steam 素材を検索中…",
  "正在读取 Steam 官方预告片…": "公式予告編読込中…",
  "正在读取…": "読込中…",
  "动态壁纸已下载，当前仅预览静态图；播放由全局开关控制": "動画取得済。再生は共通設定に従います",
  "启动文件为空": "起動先なし",
  "启动文件不可用": "起動先無効",
  "已加入": "追加済",
  "未加入": "未追加",
  "已加入 Steam": "Steam 追加済",
  "部分 Steam 账户无法读取，暂不能移出": "一部の利用者情報を取得できないため削除不可",
  "原生 Steam": "Steam 純正",
  "卡片冲突": "カード競合",
  "不适用": "対象外",
  "壁纸操作没有返回有效的游戏回执，请刷新后确认。": "壁紙操作未確認。更新してください。",
  "暂无动态壁纸，按 A 可替换或重新下载": "動画なし。A で変更・再取得",
  "Steam 已安装，暂未检测到可用的账户目录": "Steam 導入済。利用者情報なし",
  "未检测到 Steam，请先安装 Steam": "Steam を導入してください",
  "Steam 账户检测失败，可重新检测": "Steam 利用者検出失敗。再試行可能",
  "暂未检测到可用的 Steam 账户目录。若已登录 Steam，请返回此窗口或重新打开游戏库以重新检测；这不代表 Steam 当前未登录。": "利用者情報なし。ログイン済の場合は画面に戻るか再度開いてください。",
  "YeMan自定义游戏库": "YeMan 個別ライブラリ",
  "Steam自定义游戏库": "Steam 個別ライブラリ",
  "STEAM 大屏": "Steam 大画面",
  "自定义游戏库": "個別ライブラリ",
  "独立管理扫描目录、名称验证与 Steam 导入。": "検索場所・名称確認・Steam 登録を管理",
  "打开自定义游戏库": "個別ライブラリを開く",
  "Steam 大屏": "Steam 大画面",
  "正在读取游戏库…": "読込中…",
  "Steam 检测中": "Steam 検出中",
  "返回主菜单": "主画面へ",
  "立即补齐壁纸": "不足壁紙を取得",
  "等待加入": "追加待ち",
  "已加入Steam": "Steam 追加済",
  "原生Steam": "Steam 純正",
  "需处理": "要確認",
  "不加入": "除外",
  "游戏库": "游戏庫",
  "选择文件夹": "フォルダー選択",
  "单独添加": "個別追加",
  "选择 EXE": "EXE 選択",
  "同步到全部 Steam 大屏用户": "全 Steam 利用者に同期",
  "发现的 Steam 用户将使用同一批选择同步": "検出した全利用者に同じ選択内容を同期",
  "全选": "全選択",
  "反选": "選択反転",
  "手动刷新": "手動更新",
  "点击加入": "押して追加",
  "点击删除": "押して削除",
  "当前页面没有项目": "項目なし",
  "切换页面或等待识别完成。": "頁を変更するか検出完了までお待ちください。",
  "正在处理": "処理中",
  "取消": "取消",
  "确认操作": "操作確認",
  "确认": "確認",
  "同时从 Steam 移除": "Steam からも削除",
  "加入 Steam": "Steam に追加",
  "知道了": "了解",
  "编辑游戏页面": "ゲーム編集",
  "游戏信息": "ゲーム情報",
  "暂无封面": "表紙なし",
  "暂无横版封面": "横型表紙なし",
  "暂无壁纸": "壁紙なし",
  "同步 Steam 素材": "Steam 素材同期",
  "候选主程序": "実行候補",
  "页面归类": "表示分類",
  "自动分类": "自動分類",
  "Steam 状态": "Steam 状態",
  "未确认": "未確認",
  "修复 Steam 运行状态": "Steam 起動状態修復",
  "移出 Steam": "Steam から削除",
  "游戏名称": "ゲーム名",
  "Steam AppID（优先）": "Steam AppID（優先）",
  "清空": "消去",
  "启动方式": "起動方式",
  "普通启动": "通常起動",
  "VBS 高级启动（自动）": "VBS 起動（自動）",
  "VBS 高级启动（手动）": "VBS 起動（手動）",
  "启动文件": "起動先",
  "选择文件": "ファイル選択",
  "默认": "標準",
  "启动代码（CMD）": "起動命令（CMD）",
  "打开目录": "場所を開く",
  "自动识别": "自動検出",
  "保存内容": "内容保存",
  "启动文件 VBS": "起動 VBS",
  "加入Steam": "Steam に追加",
  "删除记录": "記録削除",
  "返回": "戻る",
  "新建": "新規",
  "更新": "更新",
  "删除": "削除",
  "素材操作": "素材操作",
  "封面": "表紙",
  "选择操作；方向键移动，按 A 确认，按 B 关闭。": "方向キーで選択、A で決定、B で閉じる。",
  "搜索": "検索",
  "替换": "変更",
  "图片候选": "候補画像",
  "选择封面": "表紙選択",
  "下载清晰度": "取得画質",
  "720p 优先（默认）": "720p 優先（標準）",
  "480p 优先": "480p 優先",
  "1080p 优先": "1080p 優先",
  "暂无合格候选": "候補なし",
  "动态壁纸播放设置": "動画壁紙再生設定",
  "播放形式": "再生方式",
  "随机播放": "無作為再生",
  "从头播放": "先頭から再生",
  "跳过片头": "冒頭省略",
  "播放时长": "再生時間",
  "自动识别结果": "自動検出結果",
  "选择名称和 ID": "名称・ID 選択",
  "正在后台搜索候选，不会阻塞编辑页面": "検索中も編集可能です",
  "确认加入": "追加確認",
  "删除 Steam 快捷方式": "Steam 登録削除",
  "确认删除": "削除確認",
  "选择 / 输入": "選択／入力",
  "编辑": "編集",
  "游戏": "游戏",
  "管理": "管理",
  "游戏库来源": "登録元",
  "单独添加游戏": "ゲーム個別追加",
  "壁纸等待下载": "壁紙取得待ち",
  "返回主程序": "本体へ戻る",
  "标准": "標準",
  "紧凑": "縮小",
  "选择": "選択",
  "编辑 / 单独加入": "編集／個別追加",
  "游戏库分类统计：等待加入、已加入、需处理、不加入": "分類集計：追加待ち・追加済・要確認・除外",
  "游戏库导航": "一覧操作",
  "游戏库页面": "一覧画面",
  "Steam 大屏同步操作": "Steam 大画面同期",
  "正在检测 Steam 状态": "Steam 状態検出中",
  "本轮忽略 CPU 和游戏暂停；电池、启动与磁盘保护保留": "今回のみ CPU・ゲーム制限を除外。電池・起動・容量保護は維持",
  "动态壁纸下载进度": "動画壁紙取得状況",
  "正在检查 Steam 状态": "Steam 状態確認中",
  "搜索游戏名称": "ゲーム名検索",
  "搜索游戏名称…": "ゲーム名検索…",
  "封面密度": "表紙密度",
  "双击编辑": "二度押しで編集",
  "已选中，点击或按 A 取消选择；按 X 编辑": "選択済。A で解除、X で編集",
  "未选中，点击或按 A 选择；按 X 编辑": "未選択。A で選択、X で編集",
  "按 X 编辑": "X で編集",
  "指定封面、横版与壁纸": "表紙・横型・壁紙指定",
  "封面操作": "表紙操作",
  "横版封面操作": "横型表紙操作",
  "壁纸操作": "壁紙操作",
  "当前动态壁纸下载进度": "動画壁紙取得状況",
  "壁纸设置": "壁紙設定",
  "壁纸类型": "壁紙種類",
  "选择唯一主 EXE": "主 EXE を一つ選択",
  "选择页面归类": "分類選択",
  "手柄按 A 输入，按 B 返回导航": "A で入力、B で戻る",
  "手柄选中后按 A 输入，按 B 返回导航": "選択後 A で入力、B で戻る",
  "选择游戏名称候选": "名称候補選択",
  "启动配置": "起動設定",
  "选择项目": "項目選択",
  "关闭": "無効",
  "关闭，按 B 返回": "B で閉じる",
  "动态壁纸下载清晰度": "動画壁紙画質",
  "动态壁纸搜索词": "動画壁紙検索語",
  "输入游戏名称": "ゲーム名入力",
  "关闭播放设置": "再生設定終了",
  "视频候选": "動画候補",
  "选择动态壁纸": "動画壁紙選択",
  "重新搜索": "再検索",
  "正在加入下载队列…": "取得待ちに追加中…",
  "动态壁纸下载": "動画壁紙取得",
  "正在下载 MP4…": "MP4 取得中…",
  "静态壁纸": "静止壁紙",
  "动态壁纸": "動画壁紙",
  "播放设置": "再生設定",
  "不跳过": "省略なし",
  "8 秒（推荐）": "8 秒（推奨）",
  "完整播放": "全編再生",
  "管理需要扫描的游戏目录。移除来源不会删除游戏文件。": "検索先を管理。登録解除してもゲーム本体は削除されません。",
  "选择一个游戏的主程序，沿用原有识别与加入流程。": "実行ファイルを選択して通常の検出・登録を続行します。",
  "返回游戏库": "一覧へ戻る",
  "当前分类没有游戏": "該当作品無",
  "选择游戏库目录": "登録場所選択",
  "选择游戏主程序": "実行ファイル選択",
  "暂无单独添加的游戏": "個別登録なし",
  "选择目录": "場所選択",
  "移除": "解除",
  "正在保存…": "保存中…",
  "正在处理…": "処理中…",
  "排队处理中…": "処理待ち…",
  "Steam 运行中": "Steam 起動中",
  "Steam 已关闭，可以导入": "Steam 終了済・登録可",
  "点击请求 Steam 温和退出": "Steam に終了を要求",
  "Steam 已关闭，可以导入；点击重新检测": "登録可能。押して再検出",
  "Steam 正在运行，点击后关闭 Steam；关闭后再点击加入 Steam": "Steam 終了後に再度追加してください",
  "正在检测 Steam 账户": "Steam 利用者検出中",
  "Steam 账户检测失败，可重新检测。": "利用者検出失敗。再検出可能。",
  "Steam AppID 尚未正式验证，不能加入；双击或按 X 编辑": "AppID 未確認のため追加不可。二度押しまたは X で編集",
  "Steam 安装状态待确认": "Steam 導入未確認",
  "原生 Steam 游戏不能通过自定义库重复导入": "Steam 純正ゲームは重複登録不可",
  "加入当前页中已选中的项目（SteamID、封面和壁纸可为空）": "選択済項目を追加（ID・表紙・壁紙は任意）",
  "选择名称候选…": "名称候補選択…",
  "还原 Steam 启动方式": "Steam 起動方式復元",
  "已有启动文件": "起動先あり",
  "尚无启动文件": "起動先なし",
  "选择游戏名称和 ID": "ゲーム名・ID 選択",
  "搜索结果已失效，请重新搜索。": "検索結果期限切れ。再検索してください。",
  "选择横版封面": "横型表紙選択",
  "选择壁纸": "壁紙選択",
  "横版封面": "横型表紙",
  "壁纸": "壁紙",
  "修复Steam素材": "Steam 素材修復",
  "扫描游戏库": "一覧検索",
  "动态壁纸预览": "動画壁紙表示",
  "启动保护：前 30 秒不自动下载": "起動後 30 秒は自動取得停止",
  "电池模式，自动下载已停止": "電池駆動中は自動取得停止",
  "正在确认供电，暂不自动下载": "給電確認中は自動取得停止",
  "正在检测 CPU 负载": "CPU 負荷検出中",
  "CPU 负载下降，稳定后继续下载": "CPU 負荷安定後に再開",
  "停止本轮补齐": "今回の取得を停止",
  "正在刮削": "素材検索中",
  "扫描非Steam游戏加入Steam大屏": "非 Steam ゲームを検索して大画面へ追加",
  "YeManCC附带程序": "YeManCC 付属機能",
  "Steam 卡片冲突": "Steam 登録競合",
  "更新 Steam 启动": "Steam 起動更新",
  "正在准备本轮队列": "取得準備中",
  "等待补齐动态壁纸": "動画壁紙の取得待ち",
  "壁纸下载状态暂不可读，等待恢复": "壁紙取得状態の復帰待ち",
  "壁纸后台下载已关闭": "壁紙自動取得無効",
  "后台下载等待恢复": "自動取得再開待ち",
  "壁纸后台下载已暂停，条件恢复后继续": "条件復帰後に壁紙取得再開",
  "壁纸后台下载等待恢复": "壁紙取得再開待ち",
  "部分历史记录待确认": "一部履歴未確認",
  "断点续传": "途中再開",
  "正在准备壁纸": "壁紙準備中",
  "本轮已处理": "今回処理済",
  "等待下载进程接入": "取得処理待ち",
  "网络下载中断，等待自动重试": "通信中断。再試行待ち",
  "下载无进展，已退出并等待重试": "取得停止。再試行待ち",
  "游戏库下载组件待更新": "取得機能更新待ち",
  "所选视频已失效，请重新搜索；原壁纸已保留": "動画期限切れ。元壁紙を維持。再検索してください",
  "游戏库目录已变化，请重新打开这张卡片后再保存。": "登録場所変更。再度開いて保存してください。",
  "请先完全退出 Steam，再重新操作。未修改卡片。": "Steam 完全終了後に再試行してください。変更なし。",
  "当前页面没有已选中的项目。": "選択項目なし。",
  "目标：所有已发现的 Steam 用户（逐账户备份）": "対象：全 Steam 利用者（個別退避）",
  "未检测到 Steam。请先安装 Steam，再返回此窗口重新检测。": "Steam 導入後に再検出してください。",
  "下载 Steam": "Steam 取得",
  "选择名称候选": "名称候補選択"
} : libraryEnglish ? {
  "YeMan自定义游戏库 / 管理": "YeMan Library / Manage",
  "单独加入": "Add",
  "暂无候选名称，请修改名称后再次自动识别。": "No names found. Edit the name and retry.",
  "搜索结果已失效": "Results expired",
  "正在获取候选图片": "Loading images…",
  "搜索完成后可直接选择素材": "Choose artwork when the search finishes.",
  "搜索失败，可返回后改用“指定图片”": "Search failed. Go back to choose an image.",
  "图片不可用": "Image unavailable",
  "图片候选不可用": "No image available",
  "预览失败，仍可点击下载原图": "Preview failed. Click to download the original.",
  "预览加载失败，请再按一次“动态壁纸”重试": "Preview failed. Press Video to retry.",
  "正在查询非 Steam 素材…": "Searching for non-Steam artwork…",
  "正在读取 Steam 官方预告片…": "Loading Steam trailers…",
  "正在读取…": "Loading…",
  "动态壁纸已下载，当前仅预览静态图；播放由全局开关控制": "Downloaded. Enable video playback in global settings.",
  "启动文件为空": "Launch file empty",
  "启动文件不可用": "Launch file unavailable",
  "已加入": "In Steam",
  "未加入": "Not added",
  "已加入 Steam": "Added to Steam",
  "部分 Steam 账户无法读取，暂不能移出": "Cannot remove: some accounts are unavailable",
  "原生 Steam": "Steam game",
  "卡片冲突": "Shortcut conflict",
  "不适用": "N/A",
  "壁纸操作没有返回有效的游戏回执，请刷新后确认。": "Wallpaper change unconfirmed. Refresh to check.",
  "暂无动态壁纸，按 A 可替换或重新下载": "No video. Press A to replace or download.",
  "Steam 已安装，暂未检测到可用的账户目录": "Steam installed. No account folder found.",
  "未检测到 Steam，请先安装 Steam": "Install Steam first.",
  "Steam 账户检测失败，可重新检测": "Account check failed. Retry.",
  "暂未检测到可用的 Steam 账户目录。若已登录 Steam，请返回此窗口或重新打开游戏库以重新检测；这不代表 Steam 当前未登录。": "No Steam account folder found. If signed in, return here or reopen the library to retry.",
  "YeMan自定义游戏库": "YeMan Library",
  "Steam自定义游戏库": "Steam Library",
  "STEAM 大屏": "STEAM BIG PICTURE",
  "自定义游戏库": "Custom Library",
  "独立管理扫描目录、名称验证与 Steam 导入。": "Manage folders, game names and Steam imports.",
  "打开自定义游戏库": "Open library",
  "Steam 大屏": "Steam Big Picture",
  "正在读取游戏库…": "Loading library…",
  "Steam 检测中": "Checking Steam",
  "返回主菜单": "Main menu",
  "立即补齐壁纸": "Get wallpapers",
  "等待加入": "To add",
  "已加入Steam": "In Steam",
  "原生Steam": "Steam games",
  "需处理": "Review",
  "不加入": "Excluded",
  "游戏库": "Library",
  "选择文件夹": "Choose folder",
  "单独添加": "Add game",
  "选择 EXE": "Choose EXE",
  "同步到全部 Steam 大屏用户": "Sync to all Steam users",
  "发现的 Steam 用户将使用同一批选择同步": "All detected accounts share this selection.",
  "全选": "Select all",
  "反选": "Invert",
  "手动刷新": "Refresh",
  "点击加入": "Add",
  "点击删除": "Remove",
  "当前页面没有项目": "Nothing here",
  "切换页面或等待识别完成。": "Switch tabs or wait for detection.",
  "正在处理": "Working",
  "取消": "Cancel",
  "确认操作": "Confirm action",
  "确认": "Confirm",
  "同时从 Steam 移除": "Also remove from Steam",
  "加入 Steam": "Add to Steam",
  "知道了": "OK",
  "编辑游戏页面": "Edit game",
  "游戏信息": "Game info",
  "暂无封面": "No cover",
  "暂无横版封面": "No banner",
  "暂无壁纸": "No wallpaper",
  "同步 Steam 素材": "Sync Steam art",
  "候选主程序": "Executables",
  "页面归类": "Category",
  "自动分类": "Automatic",
  "Steam 状态": "Steam status",
  "未确认": "Unverified",
  "修复 Steam 运行状态": "Repair Steam status",
  "移出 Steam": "Remove from Steam",
  "游戏名称": "Game name",
  "Steam AppID（优先）": "Steam AppID (preferred)",
  "清空": "Clear",
  "启动方式": "Launch mode",
  "普通启动": "Standard",
  "VBS 高级启动（自动）": "VBS (auto)",
  "VBS 高级启动（手动）": "VBS (manual)",
  "启动文件": "Launch file",
  "选择文件": "Choose file",
  "默认": "Default",
  "启动代码（CMD）": "Launch command (CMD)",
  "打开目录": "Open folder",
  "自动识别": "Detect",
  "保存内容": "Save",
  "启动文件 VBS": "VBS launch file",
  "加入Steam": "Add to Steam",
  "删除记录": "Delete record",
  "返回": "Back",
  "新建": "New",
  "更新": "Update",
  "删除": "Delete",
  "素材操作": "Artwork",
  "封面": "Cover",
  "选择操作；方向键移动，按 A 确认，按 B 关闭。": "Move with arrows. A selects, B closes.",
  "搜索": "Search",
  "替换": "Replace",
  "图片候选": "Images",
  "选择封面": "Choose cover",
  "下载清晰度": "Quality",
  "720p 优先（默认）": "720p (default)",
  "480p 优先": "480p",
  "1080p 优先": "1080p",
  "暂无合格候选": "No matches",
  "动态壁纸播放设置": "Video wallpaper settings",
  "播放形式": "Playback",
  "随机播放": "Shuffle",
  "从头播放": "From start",
  "跳过片头": "Skip intro",
  "播放时长": "Duration",
  "自动识别结果": "Matches",
  "选择名称和 ID": "Choose name and ID",
  "正在后台搜索候选，不会阻塞编辑页面": "Searching in the background…",
  "确认加入": "Confirm import",
  "删除 Steam 快捷方式": "Remove Steam shortcut",
  "确认删除": "Confirm removal",
  "选择 / 输入": "Select / Type",
  "编辑": "Edit",
  "游戏": "Games",
  "管理": "Manage",
  "游戏库来源": "Folders",
  "单独添加游戏": "Add game",
  "壁纸等待下载": "Wallpapers queued",
  "返回主程序": "Back to YMCC",
  "标准": "Standard",
  "紧凑": "Compact",
  "选择": "Select",
  "编辑 / 单独加入": "Edit / Add",
  "游戏库分类统计：等待加入、已加入、需处理、不加入": "Game counts by category",
  "游戏库导航": "Library navigation",
  "游戏库页面": "Library pages",
  "Steam 大屏同步操作": "Steam sync",
  "正在检测 Steam 状态": "Checking Steam status",
  "本轮忽略 CPU 和游戏暂停；电池、启动与磁盘保护保留": "Ignore CPU and game pauses this time. Battery, startup and disk limits still apply.",
  "动态壁纸下载进度": "Video download progress",
  "正在检查 Steam 状态": "Checking Steam status",
  "搜索游戏名称": "Search games",
  "搜索游戏名称…": "Search games…",
  "封面密度": "Cover density",
  "双击编辑": "Double-click to edit",
  "已选中，点击或按 A 取消选择；按 X 编辑": "Selected. Click or press A to deselect. X to edit.",
  "未选中，点击或按 A 选择；按 X 编辑": "Click or press A to select. X to edit.",
  "按 X 编辑": "Press X to edit",
  "指定封面、横版与壁纸": "Set cover, banner and wallpaper",
  "封面操作": "Cover actions",
  "横版封面操作": "Banner actions",
  "壁纸操作": "Wallpaper actions",
  "当前动态壁纸下载进度": "Current wallpaper progress",
  "壁纸设置": "Wallpaper settings",
  "壁纸类型": "Wallpaper type",
  "选择唯一主 EXE": "Select one main EXE",
  "选择页面归类": "Choose category",
  "手柄按 A 输入，按 B 返回导航": "A to type, B to return",
  "手柄选中后按 A 输入，按 B 返回导航": "A to type, B to return",
  "选择游戏名称候选": "Choose a game name",
  "启动配置": "Launch settings",
  "选择项目": "Choose item",
  "关闭": "Close",
  "关闭，按 B 返回": "Close (B)",
  "动态壁纸下载清晰度": "Video quality",
  "动态壁纸搜索词": "Wallpaper search",
  "输入游戏名称": "Enter game name",
  "关闭播放设置": "Close playback settings",
  "视频候选": "Videos",
  "选择动态壁纸": "Choose video",
  "重新搜索": "Search again",
  "正在加入下载队列…": "Queuing…",
  "动态壁纸下载": "Wallpaper download",
  "正在下载 MP4…": "Downloading MP4…",
  "静态壁纸": "Image",
  "动态壁纸": "Video",
  "播放设置": "Playback",
  "不跳过": "Off",
  "8 秒（推荐）": "8 s (recommended)",
  "完整播放": "Full video",
  "管理需要扫描的游戏目录。移除来源不会删除游戏文件。": "Choose folders to scan. Removing a folder keeps your games.",
  "选择一个游戏的主程序，沿用原有识别与加入流程。": "Choose the main executable to detect and add a game.",
  "返回游戏库": "Back to library",
  "当前分类没有游戏": "No games here",
  "选择游戏库目录": "Choose folder",
  "选择游戏主程序": "Choose game EXE",
  "暂无单独添加的游戏": "No games added manually",
  "选择目录": "Select folder",
  "移除": "Remove",
  "正在保存…": "Saving…",
  "正在处理…": "Working…",
  "排队处理中…": "Queued…",
  "Steam 运行中": "Steam running",
  "Steam 已关闭，可以导入": "Ready to import",
  "点击请求 Steam 温和退出": "Request Steam exit",
  "Steam 已关闭，可以导入；点击重新检测": "Steam closed. Click to check again.",
  "Steam 正在运行，点击后关闭 Steam；关闭后再点击加入 Steam": "Click to close Steam, then click again to import.",
  "正在检测 Steam 账户": "Checking Steam accounts",
  "Steam 账户检测失败，可重新检测。": "Steam account check failed. Retry.",
  "Steam AppID 尚未正式验证，不能加入；双击或按 X 编辑": "Unverified Steam AppID. Double-click or press X to edit.",
  "Steam 安装状态待确认": "Steam installation unverified",
  "原生 Steam 游戏不能通过自定义库重复导入": "Steam games cannot be imported twice.",
  "加入当前页中已选中的项目（SteamID、封面和壁纸可为空）": "Import selected games. Steam ID and artwork are optional.",
  "选择名称候选…": "Choose name…",
  "还原 Steam 启动方式": "Restore Steam launch mode",
  "已有启动文件": "Launch file found",
  "尚无启动文件": "No launch file",
  "选择游戏名称和 ID": "Choose game name and ID",
  "搜索结果已失效，请重新搜索。": "Results expired. Search again.",
  "选择横版封面": "Choose banner",
  "选择壁纸": "Choose wallpaper",
  "横版封面": "Banner",
  "壁纸": "Wallpaper",
  "修复Steam素材": "Repair artwork",
  "扫描游戏库": "Scan library",
  "动态壁纸预览": "Wallpaper preview",
  "启动保护：前 30 秒不自动下载": "Downloads start after 30 seconds",
  "电池模式，自动下载已停止": "Downloads paused on battery",
  "正在确认供电，暂不自动下载": "Checking power source",
  "正在检测 CPU 负载": "Checking CPU load",
  "CPU 负载下降，稳定后继续下载": "Waiting for CPU load to stabilize",
  "停止本轮补齐": "Stop downloads",
  "正在刮削": "Fetching",
  "扫描非Steam游戏加入Steam大屏": "Import non-Steam games",
  "YeManCC附带程序": "YMCC companion",
  "Steam 卡片冲突": "Steam shortcut conflict",
  "更新 Steam 启动": "Update launch",
  "正在准备本轮队列": "Preparing downloads",
  "等待补齐动态壁纸": "Waiting for wallpapers",
  "壁纸下载状态暂不可读，等待恢复": "Wallpaper status unavailable",
  "壁纸后台下载已关闭": "Wallpaper downloads off",
  "后台下载等待恢复": "Waiting to resume",
  "壁纸后台下载已暂停，条件恢复后继续": "Wallpapers paused. Will resume automatically.",
  "壁纸后台下载等待恢复": "Waiting to resume downloads",
  "部分历史记录待确认": "History unverified",
  "断点续传": "Resuming",
  "正在准备壁纸": "Preparing wallpaper",
  "本轮已处理": "Processed",
  "等待下载进程接入": "Waiting for downloader",
  "网络下载中断，等待自动重试": "Disconnected. Will retry.",
  "下载无进展，已退出并等待重试": "Stalled. Will retry.",
  "游戏库下载组件待更新": "Update the downloader",
  "所选视频已失效，请重新搜索；原壁纸已保留": "Video expired. Search again. Previous wallpaper kept.",
  "游戏库目录已变化，请重新打开这张卡片后再保存。": "Folder changed. Reopen the game before saving.",
  "请先完全退出 Steam，再重新操作。未修改卡片。": "Exit Steam and try again. No changes made.",
  "当前页面没有已选中的项目。": "No games selected.",
  "目标：所有已发现的 Steam 用户（逐账户备份）": "All Steam users (individual backups)",
  "未检测到 Steam。请先安装 Steam，再返回此窗口重新检测。": "Steam not detected. Install Steam and return to check again.",
  "下载 Steam": "Download Steam",
  "选择名称候选": "Choose a name"
} : null;
function libraryText(value) {
  if (!libraryLabels || typeof value !== 'string' || !/[一-龥]/.test(value)) return value;
  const key = value.trim();
  if (libraryLabels[key]) return value.replace(key, () => libraryLabels[key]);
  const card = /^(.*)，(已选中，点击或按 A 取消选择；按 X 编辑|未选中，点击或按 A 选择；按 X 编辑|按 X 编辑|Steam 安装状态待确认|Steam AppID 尚未正式验证，不能加入；双击或按 X 编辑)$/.exec(key);
  if (card) return card[1] + ', ' + libraryLabels[card[2]];
  if(libraryJapanese) return value.replace(/^动态壁纸选择或下载请求未完成：(.+)；可重试候选或重新搜索，完成前保留当前壁纸。$/, '動画取得未完了：$1。再試行または再検索してください。元壁紙は維持されます。')
    .replace(/^\[(\d+) 件\] 项目 · 已确认 \[(\d+) 件\] 主程序$/, '$1 件・実行先確認済 $2 件')
    .replace(/^已发现 (\d+) 个 Steam 大屏用户，将自动同步全部用户$/, 'Steam 利用者 $1 名に同期')
    .replace(/\[已选(\d+)个\]/g,'[選択 $1 件]').replace(/\[(\d+)个\]/g,'[$1 件]')
    .replace(/^\[(\d+)\] 项目 · 已确认 \[(\d+)\] 主程序$/, '$1 件・実行先確認済 $2 件')
    .replace(/^已确认 \[(\d+)\] · 待确认 \[(\d+)\]$/, '確認済 $1 件・確認待ち $2 件')
    .replace(/^(\d+) 个游戏/,'$1 本').replace(/^(\d+) 列 · 一屏 (\d+) 张$/, '$1 列・画面内 $2 件')
    .replace(/^(\d+p) 优先$/,'$1 優先').replace(/^已确认 Steam AppID /,'確認済 Steam AppID ').replace(/^搜索词：/,'検索語：')
    .replace(/（优先产品名称，其次 EXE）$/,'（製品名優先、次に EXE）')
    .replace(/^当前确定 · /,'現在選択 · ').replace(/^正在搜索：/,'検索中：')
    .replace(/^将把 (\d+) 个已选中项目同步到全部 Steam 大屏用户。$/,'選択中の $1 件を全 Steam 利用者に同期しますか？')
    .replace(/^CPU 占用超过 (\d+)%.*$/,'CPU 使用率 $1% 超過。取得停止中。')
    .split(' · ').map(part=>/[一-龥]/.test(part)&&libraryLabels[part]||part).join(' · ');
  return value.replace(/^动态壁纸选择或下载请求未完成：(.+)；可重试候选或重新搜索，完成前保留当前壁纸。$/, 'Video request failed: $1. Retry or search again. Current wallpaper kept.')
    .replace(/^已发现 (\d+) 个 Steam 大屏用户，将自动同步全部用户$/, 'Syncing all Steam accounts ($1)')
    .replace(/\[已选(\d+)个\]/g, '[$1 selected]').replace(/\[(\d+)个\]/g, '[$1]')
    .replace(/^\[(\d+)\] 项目 · 已确认 \[(\d+)\] 主程序$/, '$1 items · $2 verified')
    .replace(/^已确认 \[(\d+)\] · 待确认 \[(\d+)\]$/, '$1 verified · $2 pending')
    .replace(/^(\d+) 个游戏/, (_, n) => n === '1' ? '1 game' : n + ' games')
    .replace(/^(\d+) 列 · 一屏 (\d+) 张$/, '$1 columns · $2 per screen')
    .replace(/^(\d+) 秒$/, '$1 s').replace(/^(\d+p) 优先$/, '$1')
    .replace(/^已确认 Steam AppID /, 'Steam AppID: ').replace(/^搜索词：/, 'Search: ')
    .replace(/（优先产品名称，其次 EXE）$/, ' (product name or EXE)')
    .replace(/^当前确定 · /, 'Current · ').replace(/^正在搜索：/, 'Searching: ')
    .replace(/^将把 (\d+) 个已选中项目同步到全部 Steam 大屏用户。$/, 'Sync $1 selected items to all Steam users?')
    .replace(/^CPU 占用超过 (\d+)%.*$/, 'CPU above $1%. Downloads paused.')
    .split(' · ').map(part => /[一-龥]/.test(part) && libraryLabels[part] || part).join(' · ');
}
// Only for fixed control templates, never user-supplied markup.
function libraryControls(html) {
  return libraryLabels ? html.replace(/[^<>"']*[一-龥][^<>"']*/g, libraryText) : html;
}
if (libraryLabels) {
  document.documentElement.lang = libraryJapanese ? 'ja' : 'en';
  document.title = libraryText(document.title);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (!node.parentElement.matches('script,style') && /[一-龥]/.test(node.data)) node.data = libraryText(node.data);
  }
  for (const attr of ['aria-label','aria-description','title','placeholder','alt']) {
    for (const el of document.querySelectorAll('[' + attr + ']')) el.setAttribute(attr, libraryText(el.getAttribute(attr)));
  }
}

const pending = new Map();
let requestId = 1;
let libraryPlaybackFeedbackAvailable = false, libraryPlaybackFeedbackSequence = 0, libraryPlaybackFeedback = null;
let libraryEditorSaveFeedbackAvailable = false, libraryEditorSaveFeedbackSequence = 0, libraryEditorSaveFeedback = null;
let libraryInteractionFeedbackAvailable = false, libraryLaunchFileFeedbackSequence = 0;
let libraryScanRootRemovalSequence = 0, libraryScanRootRemovalFeedback = null;
let libraryGameRemovalSequence = 0, libraryGameRemovalFeedback = null;
let librarySteamCardCommitSequence = 0, librarySteamCardCommitFeedback = null;
let snapshot = { config: {}, manualOverrides: { items: {} }, library: { games: [] }, steamPlan: { items: [], summary: {} } };
let activeTab = 'not-in-steam';
let selectedSteamTarget = { accountId: '', steamRoot: '' };
let steamRuntimeState = { running: null, steamPath: '', steamClient: null, checking: false };
let steamRuntimeRequest = null;
// Cached userdata discovery is not proof of the current Steam login state.
// Keep fresh account detection independent of slow game scans and snapshots.
let steamAccountDiscovery = null;
let steamAccountDiscoveryOwner = null;
let steamAccountRequest = null;
let steamAccountRequestOwner = null;
let steamAccountLastCheck = 0;
const STEAM_ACCOUNT_RECHECK_MS = 5000;
let steamRuntimeLastCheck = 0;
let steamRuntimeWatchTimer = 0;
let steamRuntimeWatchClosed = false;
let steamRuntimeWatchForeground = false;
let steamRuntimeWatchOpened = false;
let selectedGameDirectories = null;
let selectedSteamDirectories = null;
let selectedCategoryDirectories = { unclassified: new Set(), 'non-game': new Set() };
let selectedActionGame = null;
let editPresentationEpoch=0;
let editorArtworkRenderPending=false;
let nativeArtworkRefreshOwner=null;
let pendingSteamCommitArguments = null;
let steamCommitConfirmationPreflight = null;
let pendingSteamDeleteArguments = null;
let steamCommitRequestInFlight = false;
let editDraft = null;
let editorShortcutLifetimeRequest = null;
let confirmResolver = null;
let confirmReturnFocus = null;
const confirmationQueue = [];
const artworkPathRequests = new Map();
let busyReturnFocus = null;
let busyOwner = null;
let artworkDraft = { cover: null, long: null, wallpaper: null, dirty: { cover: false, long: false, wallpaper: false } };
let artworkPageBase = { cover: null, long: null, wallpaper: null };
let artworkSearchType = "cover";
let artworkSearchSlot = "cover";
let artworkActionType = "cover";
let artworkCandidates = [];
const artworkUnavailableUrls = new Set();
let downloadingCandidateUrl = "";
let artworkTaskToken = 0;
let artworkTaskInFlight = false;
const ARTWORK_PREFETCH_TTL_MS = 5 * 60 * 1000;
const ARTWORK_PREFETCH_MAX_PRELOADS = 16;
const ARTWORK_PREFETCH_MAX_SETTLED = 96;
const ARTWORK_PREFETCH_RETRY_BASE_MS = 30 * 1000;
const ARTWORK_SEARCH_TIMEOUT_MS = 185 * 1000;
const artworkPrefetchCache = new Map();
const artworkPreviewWarmups = new Map();
let artworkPrefetchPendingCount = 0;
let cancelInFlight = false;
let searchReturnToEdit = false;
let identitySearchInFlight = false;
let steamIdClearPending = false;
let identitySearchCancelled = false;
let editSaveInFlight = false;
const editorSaveTasks = new Map();
const steamCommitTasks = new Map();
const steamCommitReceipts = new WeakMap();
function currentRootCardTask(task){return task&&(task.dataRoot===undefined||task.dataRoot===normalizedUiPath(snapshot.dataRoot))?task:null;}
function activeCardOperation(game) {
  const key=typeof game==='string'?game:keyFor(game||{});
  const save=currentRootCardTask(editorSaveTasks.get(key)),steam=currentRootCardTask(steamCommitTasks.get(key));
  if(save?.phase==='running')return save;
  if(['queued','running'].includes(steam?.phase))return steam;
  return save||steam;
}
function nativeEditorMissingPrimary(game) { return isNativeSteamGame(game) && !game.primaryExecutable; }
function nativeCoverTarget(game) {
  const appId=String(game?.nativeSteamAppId||'');
  return nativeEditorMissingPrimary(game)&&!game.mediaOnly&&!game.nativeScanUnconfirmed&&
    game.gameDirectory&&/^[1-9]\d*$/.test(appId)&&Number(appId)<=2147483647
    ? {nativeSteamAppId:appId,gameDirectory:game.gameDirectory}:null;
}
function renderEditorOperationState() {
  if(!selectedActionGame)return;
  const key=keyFor(selectedActionGame),saving=currentRootCardTask(editorSaveTasks.get(key))?.phase==='running',steam=currentRootCardTask(steamCommitTasks.get(key));
  const save=$('#edit-save-content');if(save){const coverChanged=nativeCoverTarget(selectedActionGame)&&['cover','long'].some(type=>artworkDraft.dirty[type]||editDraft?.artworkChanged?.[type]);save.disabled=saving||nativeEditorMissingPrimary(selectedActionGame)&&!coverChanged&&editDraft?.bucket===editDraft?.originalBucket;save.textContent=libraryText(saving?'正在保存…':'保存内容');}
  const join=$('#edit-add-to-steam');if(join){const status=editorSteamPlanStatus(selectedActionGame),conflict=steamShortcutStatusConflicted(status);join.disabled=Boolean(selectedActionGame.mediaOnly)||isNativeSteamGame(selectedActionGame)||!selectedActionGame.primaryExecutable||!key||saving||conflict||['queued','running'].includes(steam?.phase);join.textContent=libraryText(steam?.phase==='queued'?'排队处理中…':steam?.phase==='running'?'正在处理…':conflict?'Steam 卡片冲突':canUpdateEditSteamLaunch(selectedActionGame,status)?'更新 Steam 启动':'加入 Steam');}
  decorateLibrarySteamButton(join);
  const repair=$('#edit-repair-steam-artwork');
  if(repair){
    const joined=canUpdateEditSteamLaunch(selectedActionGame),missing=editorMissingSteamArtwork();
    const label=missing?'补齐 Steam 素材':'同步 Steam 素材';
    repair.classList.toggle('hidden',!joined);repair.disabled=!canRepairEditorSteamArtwork();
    if(repair.textContent!==libraryText(label))repair.textContent=libraryText(label);
    repair.title=libraryText(missing?'当前 Steam 卡片缺少：'+missing:'将已保存的素材写入各账户各自的 Steam 卡片');
    decorateLibrarySteamButton(repair);
  }
  renderEditorSteamMembership();
  const remove=$('#edit-remove-game');
  if(remove){remove.classList.toggle('hidden',Boolean(selectedActionGame.mediaOnly));remove.disabled=!canRemoveEditorRecord();}
  const operation=activeCardOperation(key);if(operation){const badge=$('#edit-status');badge.textContent=libraryText(operation.label);badge.className='badge '+(operation.phase==='failed'?'warning':'');badge.title=libraryText(operation.error||operation.label);}
}
let cardOperationFrame=0,cardOperationPending=false,cardOperationEditorPending=false;
function suspendCardOperationState(){
  if(cardOperationFrame)cancelAnimationFrame(cardOperationFrame);
  cardOperationFrame=0;
}
function refreshCardOperationState(includeEditor=true) {
  cardOperationPending=true;cardOperationEditorPending||=includeEditor;
  suspendCardOperationState();
  if(!libraryRenderAllowed())return;
  try{
    cardOperationPending=false;
    syncScrapeCardStates();
    if(cardOperationEditorPending){
      cardOperationEditorPending=false;
      if(selectedActionGame&&!$('#edit-modal').classList.contains('hidden'))renderEditDraft(selectedActionGame);
    }
  }catch(error){
    // A display projection cannot prevent an accepted operation or change its
    // result. Keep the existing demand for the next normal visible refresh.
    cardOperationPending=true;cardOperationEditorPending=true;
    reportUiError('card-operation-presentation',error);
  }
}
function renderCardOperationLibrary(diagnosticKind){
  try{
    if(document.hasFocus()&&!document.hidden&&!$('#library-view').classList.contains('hidden'))renderLibrary();else silentRenderPending=true;
  }catch(error){
    silentRenderPending=true;
    reportUiError(diagnosticKind,error);
  }
}
function scheduleCardOperationState(includeEditor=false){
  cardOperationPending=true;cardOperationEditorPending||=includeEditor;
  if(!libraryRenderAllowed()||cardOperationFrame)return;
  cardOperationFrame=requestAnimationFrame(()=>{cardOperationFrame=0;refreshCardOperationState(false);});
}
let identitySearchToken = 0;
let identitySearchJobId = '';
let identitySearchExecutable = '';
let identitySearchQuery = '';
// A typed Steam AppID is still a candidate until the user confirms the
// result. Keep it in the result list while the asynchronous provider search
// updates, instead of silently taking a fast path around player confirmation.
let identitySearchManualCandidate = null;
const manualIdentifyGenerations = new Map();
let identitySearchEllipsisTimer = 0;
let identitySearchEllipsisStep = 0;
let identitySearchLoadingWanted=false,identitySearchOwner=null,identitySearchFocusFrame=0;
let currentCardDirectory = '';
let editReturnFocusFrame=0;
let libraryFocusMemory = null;
let manualRefreshProgress = { phase: 'idle', current: 0, total: 0 };
let manualRefreshOwner = null, libraryOpenOwner = null, libraryPathPickerOwner = null;
let manualRefreshFeedback = null;
let controllerBackLastAt = 0;
let controllerBackResetTimer = 0;
const CONTROLLER_B_DOUBLE_MS = 500;
let lastDirectionalAction = '';
let lastDirectionalActionAt = 0;
const DIRECTIONAL_ACTION_DEDUPE_MS = 90;
// The modal takes DOM focus away from the card. Keep the card directory
// separately so closing the editor can return the single navigation focus to
// the exact card that opened it, even after the card's blur handler ran.
let editReturnCardDirectory = '';
const NOTICE_DURATION_MS = 8000;
const noticeQueue = [];
let noticeActive = false;
let noticeTimer = 0;
let noticeSequence = 0;
let scrapeProgressToastActive = false;
const workspaceDropdownStates = new WeakMap();
let openWorkspaceDropdownState = null;

const $ = selector => document.querySelector(selector);
const library = $('#library');
const busy = $('#busy');
const notice = $('#notice');
const libraryNotice = $('#library-notice');
// Notices are status-only surfaces. Keep them outside keyboard/gamepad focus even when visible.
[notice, libraryNotice].forEach(element => { if (element) element.inert = true; });
const toastNotice = document.createElement('section');
toastNotice.id = 'global-notice';
toastNotice.className = 'notice hidden';
toastNotice.setAttribute('role', 'status');
toastNotice.setAttribute('aria-live', 'polite');
toastNotice.setAttribute('aria-atomic', 'true');
toastNotice.inert = true;
document.body.appendChild(toastNotice);

// Keep the standalone workspace visually aligned with the parent YeManCC page.
// The entry title is a product name, while the blue section eyebrow belongs to
// the old prototype layout and should not be shown here.
const entryTitle = $('.app-heading h1');
const entrySubtitle = $('.app-heading p');
const libraryTitle = $('.library-heading h1');
if (entryTitle) entryTitle.textContent = libraryText('Steam自定义游戏库');
if (entrySubtitle) entrySubtitle.textContent = libraryText('扫描非Steam游戏加入Steam大屏');
if (libraryTitle) libraryTitle.textContent = libraryText('Steam自定义游戏库');
document.querySelectorAll('.app-heading > div, .library-heading > div').forEach(heading => {
  if (heading.querySelector('.app-brand-subtitle')) return;
  const subtitle = document.createElement('small');
  subtitle.className = 'app-brand-subtitle';
  subtitle.textContent = libraryText('YeManCC附带程序');
  const title = heading.querySelector('h1');
  if (title) title.insertAdjacentElement('afterend', subtitle);
});
// The standalone executable no longer exposes the old entry/statistics page.
// Switch the shell to the actual library view before the first async snapshot
// so the removed first-level menu cannot flash during startup.
$('#entry-view')?.classList.add('hidden');
$('#library-view')?.classList.remove('hidden');
const libraryBackButton = $('#back-entry-button');
if (libraryBackButton) {
  libraryBackButton.textContent = libraryText(window.__customSteamLibraryParentMode === true ? '返回主程序' : '关闭窗口');
}

// The main YeManCC UI uses a button trigger and a teleported listbox for its
// dropdowns. Native <select> controls are not reliable recipients of semantic
// gamepad actions inside this WebView: the browser may consume the arrow/A
// event before the workspace router sees it, and their popup chrome differs by
// Windows/WebView version. Keep the native select as the data/model endpoint,
// but expose a deterministic, controller-friendly visual control beside it.
function workspaceDropdownOptionText(option) {
  return option ? String(option.textContent || option.value || '').trim() : '';
}
function workspaceDropdownTrigger(state) { return state?.trigger || null; }
function workspaceDropdownOpen(state) { return Boolean(state?.open); }
function workspaceInputTarget(target) {
  return target && target !== document.body && isVisuallyPresent(target) &&
    !target.matches(':disabled') && !target.closest('[inert], [aria-disabled="true"], [aria-hidden="true"]');
}
function workspaceDropdownOptionAvailable(option) {
  return option && !option.hidden && !option.disabled && !option.parentElement?.matches('optgroup:disabled, optgroup[hidden]');
}
function workspaceDropdownVisibleOptions(state) {
  return [...(state?.select?.options || [])].filter(workspaceDropdownOptionAvailable);
}
function workspaceDropdownOwnerCurrent(state) {
  return state?.select?.isConnected && !state.select.matches(':disabled') && workspaceInputTarget(state.trigger) &&
    state.trigger.closest('.modal') === activeWorkspaceModal();
}
function workspaceDropdownCurrent(state) {
  return state?.open && openWorkspaceDropdownState === state && workspaceDropdownOwnerCurrent(state);
}
function workspaceDropdownSetPosition(state) {
  if (!state?.menu || !state.open || !state.trigger) return;
  const rect = state.trigger.getBoundingClientRect();
  const safe = 8;
  const desired = Math.min(360, Math.max(42, state.menu.children.length * 44 + 12));
  const below = Math.max(36, window.innerHeight - rect.bottom - safe);
  const above = Math.max(36, rect.top - safe);
  const abovePlacement = below < Math.min(desired, 360) && above > below;
  const maxHeight = Math.max(42, Math.min(desired, abovePlacement ? above : below));
  // Name candidates are the one editor dropdown allowed to grow leftward:
  // the name field lives near the right edge and a trigger-width menu clips
  // long titles. Keep other controls bounded to their own column.
  const isNameCandidates = state.select?.id === 'identity-name-candidates';
  const width = isNameCandidates
    ? Math.min(460, Math.max(rect.width, 360), window.innerWidth - safe * 2)
    : Math.max(160, Math.min(rect.width, window.innerWidth - safe * 2));
  const preferredLeft = isNameCandidates ? rect.right - width : rect.left;
  const left = Math.max(safe, Math.min(preferredLeft, window.innerWidth - safe - width));
  state.menu.style.position = 'fixed';
  state.menu.style.left = `${left}px`;
  state.menu.style.width = `${width}px`;
  state.menu.style.maxHeight = `${maxHeight}px`;
  if (abovePlacement) {
    state.menu.style.top = 'auto';
    state.menu.style.bottom = `${Math.max(safe, window.innerHeight - rect.top + 6)}px`;
  } else {
    state.menu.style.bottom = 'auto';
    state.menu.style.top = `${Math.min(window.innerHeight - safe - maxHeight, rect.bottom + 6)}px`;
  }
}
function closeWorkspaceDropdown(restoreFocus = false) {
  const state = openWorkspaceDropdownState;
  if (!state?.open) return false;
  state.open = false;
  openWorkspaceDropdownState = null;
  state.wrapper?.classList.remove('is-open');
  state.menu?.classList.remove('is-open');
  state.trigger?.setAttribute('aria-expanded', 'false');
  if (state.menu && state.wrapper && state.menu.parentElement !== state.wrapper) {
    state.menu.removeAttribute('style');
    state.wrapper.appendChild(state.menu);
  }
  if (restoreFocus && state.trigger) state.trigger.focus({ preventScroll: true });
  return true;
}
function closeWorkspaceDropdownAtBoundary(target) {
  const state = openWorkspaceDropdownState;
  if (!state?.open) return false;
  const element = target instanceof Element ? target : null;
  if (element && (state.wrapper?.contains(element) || state.menu?.contains(element))) return false;
  return closeWorkspaceDropdown(false);
}
function workspaceDropdownSelect(state, index, item, click) {
  if (item && item.parentElement !== state.menu) return;
  if (!workspaceDropdownCurrent(state)) {
    if (state === openWorkspaceDropdownState) closeWorkspaceDropdown(false);
    return;
  }
  const option = state.select.options[index];
  if (!workspaceDropdownOptionAvailable(option)) return;
  const changed = state.select.selectedIndex !== index;
  const repairBucket = !changed && (!click || click.isTrusted) && state.select.id === 'edit-bucket-select' &&
    option.value === 'auto' && !editDraft?.bucketEdits && editorBucketNeedsAliasRepair(editDraft, option.value);
  state.select.selectedIndex = index;
  closeWorkspaceDropdown(true);
  if (changed || repairBucket) {
    const event = new Event('change', { bubbles: true });
    event.workspaceBucketRepair = repairBucket;
    event.workspaceUserSelection = workspaceFeedbackTarget(state.trigger);
    event.workspaceTouchSelection = Boolean(click?.isTrusted && click.pointerType === 'touch' && event.workspaceUserSelection);
    state.select.dispatchEvent(event);
    return event.selectionChanged === true && event.workspaceUserSelection;
  }
}
function workspaceDropdownMove(state, direction) {
  if (!state?.open) return false;
  const options = workspaceDropdownVisibleOptions(state);
  if (!options.length) return true;
  const current = state.select.options[state.highlight];
  let index = options.indexOf(current);
  if (index < 0) index = direction > 0 ? -1 : options.length;
  index = Math.max(0, Math.min(options.length - 1, index + direction));
  state.highlight = [...state.select.options].indexOf(options[index]);
  state.menu.querySelectorAll('.workspace-dropdown-option').forEach(option => {
    option.classList.toggle('highlighted', Number(option.dataset.optionIndex) === state.highlight);
    option.setAttribute('data-highlighted', String(Number(option.dataset.optionIndex) === state.highlight));
  });
  const target = state.menu.querySelector(`[data-option-index="${state.highlight}"]`);
  if (target) focusWorkspaceElement(target);
  return true;
}
function refreshWorkspaceDropdown(select) {
  const state = workspaceDropdownStates.get(select);
  if (!state) return;
  const selected = select.options[select.selectedIndex];
  state.trigger.querySelector('.workspace-dropdown-label').textContent = libraryText(workspaceDropdownOptionText(selected) || '请选择');
  state.trigger.disabled = select.disabled;
  state.trigger.setAttribute('aria-disabled', String(select.disabled));
  state.menu.replaceChildren();
  if (!state.open) return;
  [...select.options].forEach((option, index) => {
    if (option.hidden || option.parentElement?.matches('optgroup[hidden]')) return;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'workspace-dropdown-option';
    item.dataset.optionIndex = String(index);
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(index === select.selectedIndex));
    item.disabled = !workspaceDropdownOptionAvailable(option);
    item.innerHTML = `<span>${escapeHtml(workspaceDropdownOptionText(option))}</span>${index === select.selectedIndex ? '<b aria-hidden="true">✓</b>' : ''}`;
    item.addEventListener('mouseenter', () => {
      if (item.disabled || item.parentElement !== state.menu || !workspaceDropdownCurrent(state)) return;
      state.highlight = index;
      state.menu.querySelectorAll('.workspace-dropdown-option').forEach(node => node.classList.remove('highlighted'));
      item.classList.add('highlighted');
    });
    item.addEventListener('click', event => {
      if (state.select.options[index] === option) workspaceDropdownSelect(state, index, item, event);
    });
    state.menu.appendChild(item);
  });
  if (state.open) {
    state.highlight = select.selectedIndex >= 0 ? select.selectedIndex : 0;
    workspaceDropdownSetPosition(state);
  }
}
function openWorkspaceDropdown(state, fromGamepad = false, initialDirection = 0) {
  if (!workspaceDropdownOwnerCurrent(state)) return false;
  if (openWorkspaceDropdownState && openWorkspaceDropdownState !== state) closeWorkspaceDropdown(false);
  if (state.open) return true;
  state.open = true;
  retireSteamRuntimeFeedback();
  if (libraryPlaybackFeedback?.modal.id === 'edit-modal') libraryPlaybackFeedback = null;
  libraryEditorSaveFeedback=null;
  manualScanFeedback=null;
  retireLibraryPathPicker();
  const revision = state.openRevision = (state.openRevision || 0) + 1;
  openWorkspaceDropdownState = state;
  state.wrapper.classList.add('is-open');
  state.menu.classList.add('is-open');
  state.trigger.setAttribute('aria-expanded', 'true');
  document.body.appendChild(state.menu);
  refreshWorkspaceDropdown(state.select);
  requestAnimationFrame(() => {
    if (revision !== state.openRevision || !workspaceDropdownCurrent(state)) return;
    if (initialDirection) workspaceDropdownMove(state, initialDirection);
    else if (fromGamepad) state.menu.querySelector(`[data-option-index="${state.highlight}"]`)?.focus({ preventScroll: true });
  });
  return true;
}
function workspaceDropdownKey(event) {
  const state = openWorkspaceDropdownState;
  const eventTarget = event.target instanceof Element ? event.target : document.activeElement;
  const accept = event.key === 'Enter' || event.key === ' ';
  const back = event.key === 'Escape' || event.key === 'Esc' || event.code === 'Escape';
  if (state) {
    if (!workspaceDropdownCurrent(state)) {
      const fromOldMenu = state.menu.contains(eventTarget) || eventTarget === state.trigger;
      closeWorkspaceDropdown(false);
      if (!accept || !fromOldMenu) return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    if (!accept && !back && !event.key.startsWith('Arrow') && !(event.workspaceAction && event.key === 'x')) return false;
    event.preventDefault();
    event.stopPropagation();
    if (back) closeWorkspaceDropdown(true);
    else if (accept) {
      const focusedOption = !event.workspaceAction && state.menu.contains(eventTarget) ? eventTarget.closest('[data-option-index]') : null;
      const changed = workspaceDropdownSelect(state, focusedOption ? Number(focusedOption.dataset.optionIndex) : state.highlight, focusedOption);
      if (event.workspaceAction && event.acceptFeedback && changed) event.selectionChanged = true;
    }
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') workspaceDropdownMove(state, event.key === 'ArrowDown' ? 1 : -1);
    return true;
  }
  const trigger = eventTarget?.closest?.('.workspace-dropdown-trigger') || null;
  const triggerState = trigger ? workspaceDropdownStates.get(trigger.closest('.workspace-dropdown')?.querySelector('select')) : null;
  if (!triggerState) return false;
  // Direction keys only move the focused control. Opening is an explicit
  // accept action, matching the YeManCC main-program interaction contract.
  if (accept) {
    event.preventDefault();
    event.stopPropagation();
    return openWorkspaceDropdown(triggerState, true);
  }
  return false;
}
function upgradeWorkspaceSelect(select) {
  if (!select) return null;
  const existing = workspaceDropdownStates.get(select);
  if (existing) { refreshWorkspaceDropdown(select); return existing; }
  const wrapper = document.createElement('div');
  wrapper.className = 'workspace-dropdown';
  wrapper.dataset.selectId = select.id || '';
  if (select.dataset.editRow) wrapper.dataset.editRow = select.dataset.editRow;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'workspace-dropdown-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', libraryText(select.getAttribute('aria-label') || '选择项目'));
  trigger.innerHTML = '<span class="workspace-dropdown-label"></span><span class="workspace-dropdown-caret" aria-hidden="true">⌄</span>';
  const menu = document.createElement('div');
  menu.className = 'workspace-dropdown-menu';
  menu.dataset.selectId = select.id || '';
  menu.setAttribute('role', 'listbox');
  const state = { select, wrapper, trigger, menu, open: false, highlight: 0 };
  workspaceDropdownStates.set(select, state);
  select.classList.add('workspace-native-select');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  select.parentElement?.insertBefore(wrapper, select);
  wrapper.append(select, trigger, menu);
  trigger.addEventListener('click', () => state.open ? closeWorkspaceDropdown(true) : openWorkspaceDropdown(state));
  select.addEventListener('change', () => refreshWorkspaceDropdown(select));
  refreshWorkspaceDropdown(select);
  return state;
}
function workspaceDropdownForSelect(select) { return select ? workspaceDropdownStates.get(select) || upgradeWorkspaceSelect(select) : null; }
function workspaceDropdownTriggerForSelect(select) { return workspaceDropdownForSelect(select)?.trigger || null; }
function upgradeEditDropdowns() {
  document.querySelectorAll('#edit-modal select, #identity-search-modal select').forEach(upgradeWorkspaceSelect);
}
function updateWorkspaceFocusMarker(target) {
  document.querySelectorAll('.workspace-focus-visible').forEach(item => item.classList.remove('workspace-focus-visible'));
  const element = target instanceof Element ? target : null;
  if (!element || element.matches('.workspace-native-select')) return;
  const inWorkspaceModal = element.closest('.modal');
  const isDropdownItem = element.matches('.workspace-dropdown-trigger, .workspace-dropdown-option');
  if (inWorkspaceModal || isDropdownItem) element.classList.add('workspace-focus-visible');
}
function libraryFocusDescriptor(target) {
  const element = target instanceof Element ? target : null;
  if (!element || !element.closest('#library-view')) return null;
  if (element.matches('.game-card')) return { type: 'card', directory: String(element.dataset.directory || '').toLocaleLowerCase() };
  if (element.matches('.page-tab')) return { type: 'tab', tab: element.dataset.tab || '' };
  if (element.matches('button[data-library-density]')) return { type: 'density', density: element.dataset.libraryDensity };
  if (element.matches('.root-row button')) {
    const list=element.closest('#root-list,#manual-game-list');
    if(list)return {type:'library-path-action',list:list.id,path:normalizedUiPath(element.closest('.root-row').querySelector('code')?.textContent)};
  }
  if (element.id) return { type: 'id', id: element.id };
  return null;
}
function rememberLibraryFocus(target) {
  const descriptor = libraryFocusDescriptor(target);
  if (descriptor) libraryFocusMemory = descriptor;
}
function resolveLibraryFocusDescriptor(descriptor) {
  if (!descriptor) return null;
  let target=null;
  if (descriptor.type === 'card') target=libraryCards().find(card => String(card.dataset.directory || '').toLocaleLowerCase() === descriptor.directory);
  else if (descriptor.type === 'tab') target=[...document.querySelectorAll('#library-view .page-tab')].find(tab => tab.dataset.tab === descriptor.tab);
  else if (descriptor.type === 'density') target=[...document.querySelectorAll('#library-view button[data-library-density]')].find(button=>button.dataset.libraryDensity===descriptor.density);
  else if (descriptor.type === 'library-path-action' && ['root-list','manual-game-list'].includes(descriptor.list)) target=[...(document.getElementById(descriptor.list)?.querySelectorAll('.root-row')||[])].find(row=>normalizedUiPath(row.querySelector('code')?.textContent)===descriptor.path)?.querySelector('button');
  else if (descriptor.type === 'id') { const element=document.getElementById(descriptor.id);if(element?.closest('#library-view'))target=element; }
  return isVisuallyPresent(target)?target:null;
}
document.addEventListener('focusin', event => { updateWorkspaceFocusMarker(event.target); rememberLibraryFocus(event.target); }, true);
document.addEventListener('pointerdown', event => { closeWorkspaceDropdownAtBoundary(event.target); }, true);
window.addEventListener('resize', () => { if (openWorkspaceDropdownState) workspaceDropdownSetPosition(openWorkspaceDropdownState); });
window.addEventListener('scroll', () => { if (openWorkspaceDropdownState) workspaceDropdownSetPosition(openWorkspaceDropdownState); }, true);

// The editor is a fixed 840px design box; this ratio is its reference viewport
// (1080p host: 1040px work area - 100px window margin - 46px titlebar). The
// editor scales as one unit, so 1080p renders 1:1 and a 720p host scales to
// 0.64 instead of clipping or scrolling. Taller viewports stay at 1:1.
const EDITOR_DESIGN_VIEWPORT_HEIGHT = 932;
function syncEditorScale() {
  const zoom = Math.min(1, window.innerHeight / EDITOR_DESIGN_VIEWPORT_HEIGHT);
  document.documentElement.style.setProperty('--edit-zoom', String(zoom));
}
syncEditorScale();
window.addEventListener('resize', syncEditorScale);

// Host JSON is persisted/user data, not an instruction or a trusted shape.
function isWorkspaceRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function isBuiltinExcludedSteamTool(row, depth = 0) {
  if (!isWorkspaceRecord(row)) return false;
  const toolName = text => {
    if (typeof text !== 'string') return false;
    const key = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (['steamworkscommonredistributables', 'steamworksshared', 'unrealengine', 'unrealengine4', 'unrealengine5', 'unityhub', 'unityeditor', 'godotengine', 'godot', 'gamemaker', 'gamemakerstudio', 'rpgmaker', 'steamcmd', 'steamvr', 'steamlink', 'steamworkssdk', 'steamsdk', 'sourcesdk', 'sourcesdkbase', 'sourcefilmmaker', 'epicgameslauncher', 'proton', 'steamlinuxruntime'].includes(key)) return true;
    return (/^unrealengine[45]\d{1,3}$/.test(key) || /^ue[45]\d{1,3}$/.test(key) || /^steamlinuxruntime\d{1,3}$/.test(key) || /^proton\d{1,3}$/.test(key));
  };
  const toolId = value => typeof value === 'number' ? value === 228980 :
    typeof value === 'string' && /^0*228980$/.test(value.trim());
  for (const key of ['nativeSteamAppId', 'steamStoreAppId', 'storefrontAppId', 'appId', 'steamAppId', 'steamId', 'steam_appid']) if (toolId(row[key])) return true;
  for (const key of ['directoryName', 'formalName', 'displayName', 'name', 'primaryProductName', 'manifestName', 'manualName', 'query']) if (toolName(row[key])) return true;
  for (const key of ['gameDirectory', 'primaryExecutable', 'nativeSteamGameDirectory', 'nativeSteamExecutable', 'executable']) {
    if (typeof row[key] === 'string' && row[key].split(/[\\/]/).some(toolName)) return true;
  }
  return depth < 3 && ['nativeSteam', 'steamNativeRecord', 'steam', 'match', 'resolvedIdentity'].some(key => isBuiltinExcludedSteamTool(row[key], depth + 1));
}
function deduplicateWorkspaceExecutables(rows, keepDirectoryEvidence) {
  const pathKey = value => typeof value === 'string' ? value.trim().replace(/^"|"$/g, '').replaceAll('/', '\\').replace(/[\\]+$/, '').toLocaleLowerCase() : '';
  const rank = row => row.steamNative === true || row.contentType === 'steam-native' ? 100
    : ['already-in-steam', 'added-to-steam'].includes(row.status) ? 90
    : row.manualGameDirectoryLocked === true || row.discoverySource === 'manual' ? 80
    : row.steamVerificationStatus === 'steam-verified' ? 70
    : ['ready', 'ready-to-add'].includes(row.status) ? 60 : 0;
  const result = [], positions = new Map();
  for (const row of rows) {
    if (isBuiltinExcludedSteamTool(row)) continue;
    if (keepDirectoryEvidence?.has(normalizedUiPath(row.primaryExecutable))) {
      result.push(row); continue;
    }
    const key = pathKey(row.primaryExecutable);
    if (!key || !positions.has(key)) {
      if (key) positions.set(key, result.length);
      result.push(row); continue;
    }
    const index = positions.get(key), prior = result[index];
    const nextDir = pathKey(row.gameDirectory), oldDir = pathKey(prior.gameDirectory);
    if (rank(row) > rank(prior) || (rank(row) === rank(prior) &&
      (nextDir.length < oldDir.length || (nextDir.length === oldDir.length && nextDir < oldDir)))) result[index] = row;
  }
  return result;
}
function normalizeWorkspaceSnapshot(value, previous = {}) {
  if (!isWorkspaceRecord(value)) throw new Error('游戏库返回的数据格式无效；已保留当前列表。');
  const previousDataRoot=previous.dataRoot;
  const dataRoot=typeof value.dataRoot==='string'?value.dataRoot:previousDataRoot;
  // Missing fields can reuse only this root's last known data. A legacy
  // response without a root field remains in its existing context.
  if(normalizedUiPath(dataRoot)!==normalizedUiPath(previousDataRoot))previous={};
  const next = { ...value, dataRoot };
  // An artwork/edit refresh can deliver the cached plan after a Steam read
  // failed or was cancelled. It cannot re-authorize actions on that cache.
  next.steamPlanReadPending = value.steamRemovalViewStale === true || value.steamPlanCacheOnly === true &&
    (!normalizedUiPath(previous.dataRoot) || previous.steamPlanReadPending === true || previous.steamPlanError != null);
  next.shortcutLifetimePlanFresh = value.steamPlanError === null && value.steamPlanCacheOnly !== true &&
    value.steamPlanSource !== 'local-scrape-fallback' && value.steamPlan?.realSteamTarget === true &&
    Array.isArray(value.steamPlan.items) && Array.isArray(value.steamAccounts?.accounts) && Array.isArray(value.library?.games);
  const warnings = [];
  const record = (input, fallback, label) => {
    if (isWorkspaceRecord(input)) return { ...input };
    if (input !== undefined) warnings.push(label);
    return isWorkspaceRecord(fallback) ? { ...fallback } : {};
  };
  const rows = (input, fallback, label, validate) => {
    if (!Array.isArray(input)) {
      if (input !== undefined) warnings.push(label);
      return Array.isArray(fallback) ? fallback.map(row => ({ ...row })) : [];
    }
    const valid = input.filter(row => isWorkspaceRecord(row) && validate(row)).map(row => ({ ...row }));
    if (valid.length !== input.length) warnings.push(label);
    // An intentionally empty list is authoritative. If any row is malformed,
    // retain the last complete list instead of silently dropping that record.
    return valid.length !== input.length && Array.isArray(fallback) ? fallback.map(row => ({ ...row })) : valid;
  };
  next.config = record(value.config, previous.config, 'config');
  for (const key of ['roots', 'trainerRoots']) {
    if (next.config[key] !== undefined && !Array.isArray(next.config[key])) {
      warnings.push('config.' + key);
      next.config[key] = Array.isArray(previous.config?.[key]) ? previous.config[key] : [];
    } else if (Array.isArray(next.config[key])) next.config[key] = next.config[key].filter(item => typeof item === 'string');
  }
  next.library = record(value.library, previous.library, 'library');
  next.library.games = rows(next.library.games, previous.library?.games, 'library.games', row => typeof row.gameDirectory === 'string' && row.gameDirectory.length > 0).map(game => {
    for (const key of ['primaryExecutable', 'directoryName', 'status', 'contentType', 'classification']) {
      if (game[key] !== undefined && game[key] !== null && typeof game[key] !== 'string') {
        warnings.push('library.games.' + key); delete game[key]; game.status = 'data-invalid-review-required';
      }
    }
    return game;
  });
  next.steamPlan = record(value.steamPlan, previous.steamPlan, 'steamPlan');
  next.steamPlan.items = rows(next.steamPlan.items, previous.steamPlan?.items, 'steamPlan.items', row =>
    (typeof row.gameDirectory === 'string' && row.gameDirectory.trim().length > 0) ||
    (typeof row.primaryExecutable === 'string' && row.primaryExecutable.trim().length > 0)).map(item => {
    for (const key of ['gameDirectory', 'primaryExecutable', 'status', 'formalName', 'steamVerificationStatus']) {
      if (item[key] !== undefined && item[key] !== null && typeof item[key] !== 'string') {
        warnings.push('steamPlan.items.' + key); delete item[key]; item.status = 'data-invalid-review-required';
      }
    }
    return item;
  });
  next.library.games = deduplicateWorkspaceExecutables(next.library.games);
  for (const key of ['unscannedGames', 'missingGames']) {
    if (Array.isArray(next.library[key])) next.library[key] = next.library[key].filter(row => !isBuiltinExcludedSteamTool(row));
  }
  const aliasExecutables = new Set();
  for (const game of next.library.games) {
    if (game.primaryExecutable && Array.isArray(game.alternateGameDirectories) &&
        game.alternateGameDirectories.some(path => typeof path === 'string' && path.length))
      aliasExecutables.add(normalizedUiPath(game.primaryExecutable));
  }
  // Keep old and current plan rows distinguishable when the scan reports a
  // directory alias. Ranking by EXE alone can discard a current conflict.
  next.steamPlan.items = deduplicateWorkspaceExecutables(next.steamPlan.items, aliasExecutables.size ? aliasExecutables : undefined);
  next.steamPlan.summary = record(next.steamPlan.summary, previous.steamPlan?.summary, 'steamPlan.summary');
  next.manualOverrides = record(value.manualOverrides, previous.manualOverrides, 'manualOverrides');
  next.manualOverrides.items = record(next.manualOverrides.items, previous.manualOverrides?.items, 'manualOverrides.items');
  next.resolvedIdentities = record(value.resolvedIdentities, previous.resolvedIdentities, 'resolvedIdentities');
  next.steamAccounts = record(value.steamAccounts, previous.steamAccounts, 'steamAccounts');
  next.steamAccounts.accounts = rows(next.steamAccounts.accounts, previous.steamAccounts?.accounts, 'steamAccounts.accounts', row => typeof row.accountId === 'string' && row.accountId.trim().length > 0);
  if (warnings.length) next.dataValidationWarnings = [...new Set(warnings)];
  next.mediaDownloads=selectMediaDownloadDisplay(value.mediaDownloads,previous.mediaDownloads,dataRoot,previousDataRoot);
  return preserveNewerEditorMedia(next,previous);
}
const manualDispatchReceiptRoots = new WeakMap();
function workspaceBridgeResult(command, result) {
  const snapshotCommands = new Set(['state', 'scan', 'prepare', 'openLibrary', 'plan', 'commit', 'saveEditor', 'deleteFromSteam', 'refreshSteamArtwork', 'removeGame']);
  if (['deleteFromSteam','refreshSteamArtwork','removeGame'].includes(command) && result?.steamWriteViewUnavailable===true && typeof result.dataRoot==='string') {
    const sameRoot=normalizedUiPath(result.dataRoot)===normalizedUiPath(snapshot.dataRoot);
    return {...(sameRoot?snapshot:{}),...result,steamPlanReadPending:true};
  }
  const isSnapshot = isWorkspaceRecord(result) && ('library' in result || 'steamPlan' in result || 'config' in result);
  if (!isSnapshot && snapshotCommands.has(command)) throw new Error('游戏库没有返回有效快照；已保留当前数据。');
  if (!isSnapshot) return result;
  const next = normalizeWorkspaceSnapshot(result, snapshot);
  if ((command === 'scan' || command === 'prepare') && result.readOnly !== true && typeof result.dataRoot === 'string' &&
      (command === 'scan' && result.scanRequest?.mode === 'manual-scan' && result.scanRequest.started === true ||
       command === 'prepare' && result.scrapeRequest?.started === true && result.scrapeRequest.queued === false))
    manualDispatchReceiptRoots.set(next, normalizedUiPath(result.dataRoot));
  if (command === 'commit') {
    // Cached and deduplicated plan rows may be useful for display, but are not proof of this write.
    const receipt = result.steamAddCompletion ?? (result.steamPlanSource === 'verified-steam-add-completion' ? result.steamPlan : null);
    if (isWorkspaceRecord(receipt)) steamCommitReceipts.set(next, receipt);
  }
  return next;
}

let workspaceActionPower;
function bindWorkspaceActionInvoke(power = workspaceActionPower) {
  return (command, arguments_, timeoutMs) => invokeWithActionPower(power, command, arguments_, timeoutMs);
}
function bindWorkspacePickerInvoke(result) {
  if (typeof result.pickerPower !== 'string' || !result.pickerPower) throw new Error('media-power-superseded');
  return bindWorkspaceActionInvoke(result.pickerPower);
}
function invoke(command, arguments_ = {}, timeoutMs = command === 'steamCommitPreflight' ? 3000 : 0) {
  return invokeWithActionPower(workspaceActionPower, command, arguments_, timeoutMs);
}
function invokeWithActionPower(actionPower, command, arguments_ = {}, timeoutMs = command === 'steamCommitPreflight' ? 3000 : 0) {
  if (command === 'cancelArtwork') retireArtworkSearchReads();
  else if (command === 'downloadArtworkCandidate' || command === 'mediaSearchVideos') retireArtworkSearchReads(arguments_);
  const id = requestId++;
  const preflightStartedAt = command === 'steamCommitPreflight' && timeoutMs > 0 ? Date.now() : null;
  return new Promise((resolve, reject) => {
    const timer = timeoutMs > 0 ? window.setTimeout(() => {
      if (!pending.delete(id)) return;
      const message = command === 'steamCommitPreflight' ? 'Steam 状态检测超时，请重试。'
        : command === 'searchIdentity' ? '搜索任务暂未响应，请稍后重试。'
        : '下载接口暂未响应，状态会自动复查；请稍后重试。';
      reject(new Error(message));
    }, timeoutMs) : 0;
    pending.set(id, { resolve, reject, command, timer, preflightStartedAt, timeoutMs,
      artworkWorkerKey: command === 'searchArtwork' ? artworkWorkerKey(arguments_) : '' });
    try {
      const request = { id, command, arguments: arguments_ };
      if (actionPower !== undefined) request.actionPower = actionPower;
      window.chrome.webview.postMessage(request);
    } catch (error) {
      pending.delete(id);
      if(timer) clearTimeout(timer);
      reportUiError('post-message', error, { command });
      reject(error);
    }
  });
}
function reportUiError(kind, error, extra = {}) {
  try {
    const value = error instanceof Error ? error : new Error(String(error ?? '未知错误'));
    window.chrome?.webview?.postMessage({ id: 0, command: 'uiError', arguments: {
      kind: String(kind || 'ui-error').slice(0, 80),
      message: String(value.message || value).slice(0, 2000),
      stack: String(value.stack || '').slice(0, 6000),
      ...extra
    }});
  } catch (_) {}
}
window.addEventListener('error', event => reportUiError('window-error', event.error || event.message, { source: event.filename || '', line: event.lineno || 0, column: event.colno || 0 }));
window.addEventListener('unhandledrejection', event => reportUiError('unhandled-rejection', event.reason));
function setBusy(visible, title = '正在处理', detail = '弱网环境下可能需要几分钟，请勿关闭窗口。', owner = null) {
  if (!visible && (owner ? busyOwner !== owner : busyOwner?.kind === 'command')) return;
  const nextOwner = visible ? owner || { kind: 'presentation' } : null;
  if (nextOwner !== busyOwner) {
    cancelInFlight = false;
    if(!nextOwner || nextOwner!==librarySteamCardCommitFeedback?.busyOwner)retireSteamRuntimeFeedback();
  }
  busyOwner = nextOwner;
  const wasVisible = !busy.classList.contains('hidden');
  if (visible && !wasVisible) busyReturnFocus = document.activeElement;
  busy.classList.toggle('hidden', !visible);
  $('#busy-title').textContent = libraryText(title);
  $('#busy-detail').textContent = libraryText(detail);
  const cancel = $('#busy-cancel');
  if (cancel) { cancel.classList.toggle('hidden', !visible); cancel.disabled = cancelInFlight; cancel.textContent = libraryText('取消'); }
  if (visible && !wasVisible) focusWorkspaceElement(visibleFocusables(busy)[0], false);
  else if (!visible && wasVisible) {
    const trigger = busyReturnFocus;
    busyReturnFocus = null;
    if (trigger?.isConnected && !trigger.disabled && !trigger.closest('.hidden')) focusWorkspaceElement(trigger, false);
  }
  if (!visible) { presentSteamAddNotice();presentQueuedConfirmations(); }
}
async function cancelActiveTask() {
  if (identitySearchInFlight) return cancelIdentitySearch();
  if (cancelInFlight || busy.classList.contains('hidden')) return;
  manualRefreshFeedback = null;
  libraryScanRootRemovalFeedback = null;
  libraryGameRemovalFeedback = null;
  if(librarySteamCardCommitFeedback?.artworkCurrent)librarySteamCardCommitFeedback=null;
  if(librarySteamCardCommitFeedback?.batchCurrent)librarySteamCardCommitFeedback=null;
  retireSteamRuntimeFeedback();
  retireLibraryPathPicker();
  const owner = busyOwner;
  cancelInFlight = true;
  setBusy(true, '正在取消当前任务', '正在终止隔离 worker，不会删除游戏文件或真实 Steam 数据。', owner);
  try { await invoke('cancelTask'); }
  catch (error) {
    if (busyOwner !== owner || owner?.context && !steamActionContextCurrent(owner.context)) return;
    showError(error, $('#library-view').classList.contains('hidden') ? notice : libraryNotice);
    cancelInFlight = false;
    setBusy(true, '正在处理', '取消请求失败，请稍后重试。', owner);
  }
}
function pauseIdentitySearchLoading(){
  if(identitySearchEllipsisTimer)clearInterval(identitySearchEllipsisTimer);
  identitySearchEllipsisTimer=0;
}
function identitySearchOwnerCurrent(owner=identitySearchOwner){
  const modal=$('#identity-search-modal');
  return Boolean(modal?.isConnected&&owner&&owner===identitySearchOwner&&owner.token===identitySearchToken&&
    owner.epoch===silentRefreshEpoch&&!silentRefreshClosed&&owner.editEpoch===editPresentationEpoch&&owner.draft===editDraft&&
    owner.dataRoot===normalizedUiPath(snapshot.dataRoot)&&selectedActionGame===owner.draft.game&&
    keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable)===owner.executable&&
    !modal.classList.contains('hidden'));
}
function syncIdentitySearchLoading(){
  const owner=identitySearchOwner;let handle=0;
  const allowed=()=>identitySearchLoadingWanted&&identitySearchOwnerCurrent(owner)&&!owner.terminal&&libraryRenderAllowed();
  if(!allowed()){pauseIdentitySearchLoading();return;}
  if(identitySearchEllipsisTimer)return;
  const paint=()=>{if(identitySearchEllipsisTimer!==handle)return;if(!allowed()){pauseIdentitySearchLoading();return;}const dots=$('#identity-search-loading-dots'),text='。'.repeat((identitySearchEllipsisStep++%3)+1);if(dots&&dots.textContent!==text)dots.textContent=text;};
  paint();handle=window.setInterval(paint,450);identitySearchEllipsisTimer=handle;
}
function startIdentitySearchLoading(){
  identitySearchJobId='';identitySearchLoadingWanted=true;identitySearchEllipsisStep=0;pauseIdentitySearchLoading();
  $('#identity-search-loading')?.classList.remove('hidden');syncIdentitySearchLoading();
}
function stopIdentitySearchLoading(){
  identitySearchLoadingWanted=false;pauseIdentitySearchLoading();const loading=$('#identity-search-loading');if(loading&&!loading.classList.contains('hidden'))loading.classList.add('hidden');
}
function cancelIdentitySearchFocus(){if(identitySearchFocusFrame)cancelAnimationFrame(identitySearchFocusFrame);identitySearchFocusFrame=0;}
function requestIdentitySearchFocus(target,owner=identitySearchOwner){
  if(!owner||!target)return;owner.focusTarget=target;cancelIdentitySearchFocus();
  if(!libraryRenderAllowed()||!identitySearchOwnerCurrent(owner))return;
  identitySearchFocusFrame=requestAnimationFrame(()=>{
    identitySearchFocusFrame=0;if(!identitySearchOwnerCurrent(owner)||!libraryRenderAllowed()||activeWorkspaceModal()!==$('#identity-search-modal')||owner.focusTarget!==target||!target.isConnected||target.closest('.hidden'))return;
    owner.focusTarget=null;target.focus({preventScroll:true});
  });
}
function retireIdentitySearch(cancelNative=true){
  const active=identitySearchInFlight,executable=identitySearchOwner?.executable||identitySearchExecutable;
  const modal=$('#identity-search-modal');
  if(openWorkspaceDropdownState&&modal?.contains(openWorkspaceDropdownState.select))closeWorkspaceDropdown(false);
  if(identitySearchOwner?.deadline)clearTimeout(identitySearchOwner.deadline);
  identitySearchOwner=null;identitySearchToken++;identitySearchCancelled=true;identitySearchInFlight=false;identitySearchJobId='';searchReturnToEdit=false;identitySearchManualCandidate=null;
  cancelIdentitySearchFocus();stopIdentitySearchLoading();modal?.classList.add('hidden');
  if(cancelNative&&active&&executable)invoke('cancelIdentitySearch',{executable}).catch(()=>{});
}
async function cancelIdentitySearch(){retireIdentitySearch();if(selectedActionGame)openEdit(selectedActionGame);}
function cancelEditorBackgroundTasks() {
  cancelArtworkPreviewWarmups();retireArtworkSearchPresentation(true);
  if(identitySearchOwner||identitySearchInFlight)retireIdentitySearch();
  if (artworkTaskInFlight || artworkPrefetchPendingCount > 0) {
    artworkTaskToken++;
    artworkTaskInFlight = false;
    downloadingCandidateUrl = '';
    invoke('cancelArtwork').catch(() => {});
  }
}
async function checkIdentitySearchPower(power){
  if(typeof power!=='string'||!power||(workspaceActionPower&&workspaceActionPower!==power))throw new Error('media-power-superseded');
  const receipt=await invokeWithActionPower(power,'checkIdentitySearchPower',{},3000);
  if(receipt?.identitySearchPower!==power)throw new Error('media-power-superseded');
}
async function presentIdentitySearch(owner){
  if(!identitySearchOwnerCurrent(owner)||!libraryRenderAllowed()||artworkSearchFrozen||!owner.presentation||owner.presentationCheck)return;
  let admitted=true;
  const pending=owner.presentation;
  if(pending.kind==='candidates'&&pending.candidates.length){
    const epoch=artworkSearchViewEpoch;
    owner.presentationCheck=true;
    try{await checkIdentitySearchPower(pending.power);}catch{admitted=false;}
    finally{owner.presentationCheck=false;}
    if(!identitySearchOwnerCurrent(owner))return;
    if(owner.presentation!==pending||epoch!==artworkSearchViewEpoch){void presentIdentitySearch(owner);return;}
    if(!libraryRenderAllowed()||artworkSearchFrozen)return;
  }
  const next=owner.presentation;owner.presentation=null;
  stopIdentitySearchLoading();
  if(next.kind==='candidates'){
    if(owner.terminal)searchReturnToEdit=false;
    renderSearchCandidates({...selectedActionGame,directoryName:owner.query,_searchQuery:owner.query},admitted?next.candidates:[],owner.query,admitted?next.power:undefined);
    if(!admitted)showNotice('搜索结果已失效，请重新搜索。',false,libraryNotice);
    else if(next.notice)showNotice(next.notice,false,libraryNotice);
  }else if(next.cancelled){
    retireIdentitySearch(false);if(selectedActionGame)openEdit(selectedActionGame);
  }else{
    searchReturnToEdit=false;$('#identity-search-list').innerHTML=libraryControls('<div class="identity-search-empty">候选名称暂未返回，可再次点击自动识别。</div>');
    if(next.error)showError(next.error,libraryNotice);else showNotice('自动识别暂未完成，原页面保持不变，可稍后重试。',false,libraryNotice);
  }
}
function finishIdentitySearch(owner,presentation){
  if(!identitySearchOwnerCurrent(owner))return;
  if(owner.deadline)clearTimeout(owner.deadline);owner.deadline=0;
  owner.terminal=true;owner.presentation=presentation;identitySearchInFlight=false;identitySearchJobId='';identitySearchLoadingWanted=false;pauseIdentitySearchLoading();
  presentIdentitySearch(owner);
}
function consumeIdentitySearchEvent(message){
  if(!identityEventMatches(message))return;
  const owner=identitySearchOwner;
  if(message.event==='identity-search-started'){
    if(libraryRenderAllowed())showNotice('候选名称正在后台搜索；结果会自动填入下拉菜单。',false,libraryNotice);
  }else if(message.event==='identity-search-complete'){
    const power=message.identitySearchPower===owner.power?owner.power:undefined;
    finishIdentitySearch(owner,{kind:'candidates',power,candidates:Array.isArray(message.candidates)?message.candidates:[]});
  }else finishIdentitySearch(owner,{kind:'failed',cancelled:message.cancelled===true});
}
function syncEditorSearchActivity(){
  if(!libraryRenderAllowed()){
    ++artworkSearchViewEpoch;
    pauseIdentitySearchLoading();cancelIdentitySearchFocus();cancelArtworkSearchFocus();cancelArtworkPreviewWarmups();return;
  }
  const owner=identitySearchOwner;
  if(identitySearchOwnerCurrent(owner)){
    presentIdentitySearch(owner);syncIdentitySearchLoading();
    if(owner.focusTarget)requestIdentitySearchFocus(owner.focusTarget,owner);
  }else pauseIdentitySearchLoading();
  presentArtworkSearch();void presentArtworkDownloadReceipt();recheckVisibleArtworkGallery();const artOwner=artworkSearchPresentationOwner;if(artworkSearchPresentationCurrent(artOwner)&&artOwner.focusTarget)requestArtworkSearchFocus(artOwner.focusTarget,artOwner);
  resumeArtworkPreviewWarmups();
}
function showNextNotice() {
  if (noticeActive || !noticeQueue.length) return;
  const item = noticeQueue.shift();
  noticeActive = true;
  const sequence = ++noticeSequence;
  toastNotice.textContent = libraryText(item.message);
  toastNotice.classList.remove('hidden', 'error');
  if (item.error) toastNotice.classList.add('error');
  noticeTimer = window.setTimeout(() => {
    if (sequence !== noticeSequence) return;
    toastNotice.classList.add('hidden');
    toastNotice.classList.remove('error');
    noticeActive = false;
    noticeTimer = 0;
    showNextNotice();
  }, NOTICE_DURATION_MS);
}
function showNotice(message, error = false, target = notice) {
  const text = String(message ?? '').trim();
  if (!text) return;
  const duplicate = (noticeActive && toastNotice.textContent === libraryText(text)) || noticeQueue.some(item => item.message === text && item.error === error);
  if (duplicate) return;
  noticeQueue.push({ message: text, error: Boolean(error), target });
  showNextNotice();
}
function setScrapeProgressToast(message, error = false) {
  const text = String(message ?? '').trim();
  if (!text) return;
  noticeQueue.length = 0;
  noticeSequence++;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = 0;
  noticeActive = true;
  scrapeProgressToastActive = true;
  toastNotice.textContent = libraryText(text);
  toastNotice.classList.remove('hidden', 'error');
  if (error) toastNotice.classList.add('error');
}
function finishScrapeProgressToast(message, error = false) {
  if (!scrapeProgressToastActive) {
    showNotice(message, error, libraryNotice);
    return;
  }
  const text = String(message ?? '').trim();
  if (text) toastNotice.textContent = libraryText(text);
  toastNotice.classList.toggle('error', Boolean(error));
  scrapeProgressToastActive = false;
  const sequence = ++noticeSequence;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    if (sequence !== noticeSequence) return;
    toastNotice.classList.add('hidden');
    toastNotice.classList.remove('error');
    noticeActive = false;
    noticeTimer = 0;
    showNextNotice();
  }, NOTICE_DURATION_MS);
}
function clearNotice(target = notice) {
  if (target) target.classList.add('hidden');
  noticeQueue.length = 0;
  noticeSequence++;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = 0;
  noticeActive = false;
  scrapeProgressToastActive = false;
  toastNotice.classList.add('hidden');
  toastNotice.classList.remove('error');
}
function showError(error, target = notice) { showNotice(error?.message || String(error), true, target); }
function confirmationCurrent(owner) {
  if(!owner||!admitWorkspaceActionReply(owner.context,{dataRoot:snapshot.dataRoot}))return false;
  try { return !owner.current||owner.current(); }
  catch(error){reportUiError('confirm-admission',error);return false;}
}
function presentQueuedConfirmations() {
  const modal=$('#confirm-modal');
  if(confirmResolver){
    if(confirmationCurrent(confirmReturnFocus))return;
    const resolve=confirmResolver;confirmResolver=null;confirmReturnFocus=null;modal.classList.add('hidden');resolve(false);
  }
  if(steamAddNotices.length)presentSteamAddNotice();
  while(confirmationQueue.length){
    const next=confirmationQueue[0];
    if(!confirmationCurrent(next)){confirmationQueue.shift();next.resolve(false);continue;}
    if(!libraryRenderAllowed()||!busy.classList.contains('hidden')||steamDecisionVisible()||steamActionContextCurrent(steamCommitConfirmationPreflight)||!$('#steam-add-notice-modal').classList.contains('hidden'))return;
    confirmationQueue.shift();confirmResolver=next.resolve;confirmReturnFocus=next;
    try{
      $('#confirm-title').textContent=libraryText(next.title);$('#confirm-message').textContent=libraryText(next.message);$('#confirm-confirm').textContent=libraryText(next.confirmLabel);
      const alternative=$('#confirm-alternative');
      alternative.textContent=libraryText(next.alternativeLabel||'');alternative.classList.toggle('hidden',!next.alternativeLabel);
      modal.classList.remove('hidden');focusModalItem(modal);return;
    }catch(error){confirmResolver=null;confirmReturnFocus=null;modal.classList.add('hidden');next.resolve(false);reportUiError('confirm-presentation',error);}
  }
  presentPendingSteamCommit();
}
function cancelPendingConfirmations() {
  const pending=confirmationQueue.splice(0),resolve=confirmResolver;confirmResolver=null;confirmReturnFocus=null;
  $('#confirm-modal').classList.add('hidden');if(resolve)resolve(false);for(const item of pending)item.resolve(false);
}
function askConfirm(title, message, confirmLabel = '确认', options = {}) {
  return new Promise(resolve => {
    const prior=confirmationCurrent(confirmReturnFocus)?confirmReturnFocus:confirmationQueue.find(confirmationCurrent);
    let target=prior?.target||(!busy.classList.contains('hidden')?busyReturnFocus:null)||document.activeElement;
    if(!prior&&target?.closest?.('#confirm-modal,#busy,#steam-add-notice-modal,#steam-commit-modal,#steam-delete-modal'))target=$('#edit-modal').classList.contains('hidden')?libraryFocusFallback():$('#edit-back-button');
    confirmationQueue.push({title,message,confirmLabel,resolve,target,descriptor:prior?.descriptor||libraryFocusDescriptor(target),inLibrary:prior?prior.inLibrary:Boolean(target?.closest?.('#library-view')),context:captureSteamActionContext(),current:options.current,alternativeLabel:options.alternativeLabel,onUserAccept:options.onUserAccept});
    presentQueuedConfirmations();
  });
}
function closeConfirm(result,userAccepted=false) {
  const acceptControl=result===true?$('#confirm-confirm'):result==='alternative'?$('#confirm-alternative'):null;
  if(acceptControl&&confirmReturnFocus?.onUserAccept&&activeWorkspaceModal()!==$('#confirm-modal'))return;
  const fromCurrentDialog=userAccepted&&acceptControl&&libraryRenderAllowed()&&workspaceFeedbackTarget(acceptControl);
  $('#confirm-modal').classList.add('hidden');const resolve=confirmResolver;confirmResolver=null;
  const owner=confirmReturnFocus;confirmReturnFocus=null;
  if(!resolve)return;
  const current=confirmationCurrent(owner);
  if(current&&fromCurrentDialog)owner.onUserAccept?.();
  try {
    // A refreshed row has a new DOM node. Restore its current path action,
    // while a retired page/root or inactive window cannot borrow that focus.
    if(current&&libraryRenderAllowed()){
      const target=isVisuallyPresent(owner.target)?owner.target:resolveLibraryFocusDescriptor(owner.descriptor)||(owner.inLibrary?libraryFocusFallback():null);
      if(target)focusWorkspaceElement(target);
    }
  } catch(error) { reportUiError('confirm-return-focus',error); }
  resolve(current?result:false);
  // Resume the caller first: accepted work can own the existing busy surface.
  // The next permission waits for its normal release rather than racing it.
  queueMicrotask(presentQueuedConfirmations);
}
function steamAccounts() { return (currentSteamAccountDiscovery() || snapshot.steamAccounts)?.accounts || []; }
function currentSteamAccountDiscovery() {
  return steamActionContextCurrent(steamAccountDiscoveryOwner) ? steamAccountDiscovery : null;
}
function ensureSteamTarget() {
  const accounts = steamAccounts();
  const current = accounts.find(item => item.accountId === selectedSteamTarget.accountId && (!selectedSteamTarget.steamRoot || item.steamRoot === selectedSteamTarget.steamRoot));
  if (current) selectedSteamTarget = { accountId: current.accountId, steamRoot: current.steamRoot || selectedSteamTarget.steamRoot };
  else if (accounts.length === 1) selectedSteamTarget = { accountId: accounts[0].accountId, steamRoot: accounts[0].steamRoot || '' };
  else if (accounts.length > 1) selectedSteamTarget = { accountId: '', steamRoot: '' };
}
function defaultSelectedDirectories() { return mergedGames().filter(game => isSteamImportReady(game) && category(game) === 'not-in-steam' && librarySidebarMatches(game)).map(keyFor); }
function defaultSelectedSteamDirectories() { return mergedGames().filter(game => category(game) === 'in-steam' && librarySidebarMatches(game)).map(keyFor); }
function selectedCommitDirectories() {
  if (activeTab === 'not-in-steam') {
    const selected = selectedGameDirectories === null ? new Set(defaultSelectedDirectories()) : selectedGameDirectories;
    return mergedGames().filter(game => category(game) === 'not-in-steam' && selected.has(keyFor(game)) && librarySidebarMatches(game)).map(keyFor);
  }
  if (activeTab === 'unclassified' || activeTab === 'non-game') {
    // Selection sets survive a background scan so a user does not lose an
    // in-progress choice. They must still be intersected with the current
    // inventory; otherwise a removed/renamed directory is sent to the native
    // worker as an unmatched selection and the whole commit is rejected.
    const available = new Set(mergedGames().filter(game => pageSelectable(game) && librarySidebarMatches(game)).map(keyFor));
    return [...(selectedCategoryDirectories[activeTab] || [])].filter(key => available.has(keyFor({ gameDirectory: key })));
  }
  return [];
}
function selectedTargetArguments(directories = selectedCommitDirectories()) { return { accountId: '', steamRoot: '', selectionMode: 'all-steam-accounts', selectedGameDirectories: [...directories] }; }

const steamReadyStatuses = new Set(['ready-to-add', 'ready-not-selected']);
function steamShortcutStatusConflicted(status) { return status === 'shortcut-id-conflict' || status === 'shortcut-id-collision'; }
const CATEGORY_ORDER = Object.freeze(['not-in-steam', 'in-steam', 'native-steam', 'unclassified', 'non-game']);
const CATEGORY_DEFINITIONS = Object.freeze({
  'not-in-steam': Object.freeze({ label: '等待加入', tone: 'good' }),
  'in-steam': Object.freeze({ label: '已加入', tone: 'steam' }),
  'native-steam': Object.freeze({ label: '原生Steam', tone: 'native-steam' }),
  unclassified: Object.freeze({ label: '需处理', tone: 'warn' }),
  'non-game': Object.freeze({ label: '不加入', tone: 'muted-badge' })
});
function ensureNativeSteamTab() {
  const tabs = document.querySelector('.page-tabs');
  if (!tabs || tabs.querySelector('[data-tab="native-steam"]')) return;
  const anchor = tabs.querySelector('[data-tab="in-steam"]');
  if (!anchor) return;
  const tab = document.createElement('button');
  tab.className = 'page-tab';
  tab.dataset.tab = 'native-steam';
  tab.type = 'button';
  tab.innerHTML = libraryControls('原生Steam <strong id="count-native-steam">[0个]</strong>');
  tab.addEventListener('click', () => { closeLibraryMenuPanels(); activeTab = 'native-steam'; renderLibrary(); });
  anchor.after(tab);
}
function isSteamReady(game) {
  const steam = game?.steam || {};
  const id = String(steam.steamStoreAppId || steam.storefrontAppId || steam.appId || '');
  // Artwork readiness is separate from an officially verified Steam identity.
  // A numeric candidate alone still cannot classify the game as identified.
  return steamReadyStatuses.has(steam.status) || (steam.identityStatus === 'verified' &&
    steam.steamVerificationStatus === 'steam-verified' && /^[1-9]\d*$/.test(id) && Number(id) <= 2147483647);
}
function isSteamImportReady(game) {
  // Waiting-to-add is an explicit user queue. SteamID and artwork are
  // optional metadata and must never prevent selecting an otherwise scanned
  // game for import.
  return category(game) === 'not-in-steam';
}
function isNonGame(game) { return game.contentType === 'non-game' || game.status === 'unrecognized-tool' || game.unrecognizedTool; }
function keyFor(game) { return game?.mediaOnly ? `media:${game.mediaKey}` : normalizedUiPath(game?.gameDirectory || ''); }
function planMap() {
  const byKey = new Map(), duplicateDirectories = new Set();
  for (const item of snapshot.steamPlan?.items || []) {
    // Directory plans belong to one card even when games share a launcher.
    // Only directory-less legacy plans may supply an EXE fallback. Normalize
    // both keys across historical slash, case and trailing-separator variants.
    const executable = normalizedUiPath(item.primaryExecutable);
    const directory = normalizedUiPath(item.gameDirectory);
    if (executable && !directory) byKey.set(executable, item);
    if (directory) {
      const key = `dir:${directory}`;
      if (byKey.has(key)) duplicateDirectories.add(directory);
      byKey.set(key, item);
    }
  }
  return { byKey, duplicateDirectories };
}
function normalizedUiPath(value) { return String(value || '').replaceAll('/', '\\').replace(/[\\]+$/, '').toLocaleLowerCase(); }
// These indexes belong to one synchronous merge/render only. Source changes,
// nested snapshot views and exceptions cannot leave a long-lived stale cache.
let libraryPathLookups = null;
function withLibraryPathLookups(action){
  if(libraryPathLookups?.snapshot===snapshot)return action();
  const previous=libraryPathLookups;
  libraryPathLookups={snapshot,indexes:new Map()};
  try{return action();}finally{libraryPathLookups=previous;}
}
function libraryPathIndex(kind,items){
  if(libraryPathLookups?.snapshot!==snapshot)return null;
  const prior=libraryPathLookups.indexes.get(kind);
  if(prior?.source===items)return prior.values;
  const values=new Map();let order=0;
  for(const [stored,value] of Object.entries(items)){
    const keys=kind==='identities'?[normalizedUiPath(stored),normalizedUiPath(value?.executable)]:[normalizedUiPath(stored)];
    if(kind!=='buckets'||value?.bucket)for(const key of keys)if(!values.has(key))values.set(key,{value,order});
    ++order;
  }
  libraryPathLookups.indexes.set(kind,{source:items,values});return values;
}
function manualOverride(executable) {
  const key=normalizedUiPath(executable);if(!key)return {};
  const items=snapshot.manualOverrides?.items||{};if(items[key])return items[key];
  const index=libraryPathIndex('overrides',items);
  if(index)return index.get(key)?.value||{};
  const found=Object.entries(items).find(([stored])=>normalizedUiPath(stored)===key);return found?.[1]||{};
}
function overlayNativeCoverOverrides(game, base) {
  if(!isNativeSteamGame(game))return base;
  const saved=snapshot.manualOverrides?.nativeCovers?.[String(game.nativeSteamAppId||'')];
  if(!isWorkspaceRecord(saved?.artworkProtection))return base;
  const merged={...base,artworkProtection:{...base.artworkProtection}};
  for(const type of ['cover','long']){
    const policy=saved.artworkProtection[type];
    if(policy==='manual'&&isWorkspaceRecord(saved[type]))merged[type]=saved[type];
    else if(policy==='deleted')delete merged[type];
    else continue;
    merged.artworkProtection[type]=policy;
  }
  return merged;
}
function resolvedIdentity(executable) {
  const key=normalizedUiPath(executable);if(!key)return {};
  const items=snapshot.resolvedIdentities||{};if(items[key])return items[key];
  const index=libraryPathIndex('identities',items);
  if(index)return index.get(key)?.value||{};
  const found=Object.entries(items).find(([stored,value])=>normalizedUiPath(stored)===key||normalizedUiPath(value?.executable)===key);return found?.[1]||{};
}
function executableLikeName(value) { return /\.(exe|dll|bin|bat|cmd)$/i.test(String(value || '').trim()) || /^(setup|unins|launcher|start|game)\d*$/i.test(String(value || '').trim()); }
function repairLegacyTitleText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u00C2\u00C3][\u00A0-\u00BF]/g, pair => {
    const code = ((pair.charCodeAt(0) & 31) << 6) | (pair.charCodeAt(1) & 63);
    return code === 0xC2 || code === 0xC3 ? pair : code === 0xA0 ? ' ' : String.fromCharCode(code);
  }).replace(/(?:[ \t\r\n\u00A0]|&#[xX]20;|&#32;|&#160;|&nbsp;)+$/, '');
}
// Only the current scan owns the native manifest. A cached account plan
// can describe a previous installation in the same directory.
function nativeCardManifestName(game) {
  const native = game?.nativeSteam;
  const id = String(game?.nativeSteamAppId || '');
  if (!/^[1-9]\d*$/.test(id) || Number(id)>2147483647 || String(native?.appId) !== id ||
      [game.steam?.nativeSteamAppId,game.steam?.steamStoreAppId].some(value=>value && String(value)!==id)) return '';
  const name = typeof native.manifestName === 'string' ? native.manifestName.trim() : '';
  return executableLikeName(name) ? '' : name;
}
function projectedGameNames(game) {
  const formal = game?.resolvedIdentity?.formalName || game?.steam?.formalName;
  const directory = game?.directoryName;
  return isNativeSteamGame(game) ? {
    formal: formal && !executableLikeName(formal) ? formal : nativeCardManifestName(game) || formal,
    directory
  } :
    {formal: repairLegacyTitleText(formal), directory: repairLegacyTitleText(directory)};
}
function gameDisplayName(game) {
  const overrideName = repairLegacyTitleText(game.override?.name);
  if (overrideName) return overrideName;
  const {formal, directory} = projectedGameNames(game);
  if (formal && !executableLikeName(formal)) return formal;
  const local = repairLegacyTitleText(game.epicDisplayName || game.primaryProductName || game.primaryFileDescription || game.steam?.suggestedName);
  const filename = normalizedUiPath(game.primaryExecutable).split(String.fromCharCode(92)).pop();
  const stem = filename.endsWith('.exe') ? filename.slice(0, -4) : filename;
  if (local && directory && (stem.endsWith('_xlate') || stem.endsWith('_translator')) && local.toLocaleLowerCase() === stem && local.toLocaleLowerCase() !== String(directory).toLocaleLowerCase()) return directory;
  return local || directory || formal || '未命名项目';
}
const MANUAL_BUCKETS = new Set(['auto', 'not-in-steam', 'in-steam', 'native-steam', 'unclassified', 'non-game']);
function validManualBucket(value) { return MANUAL_BUCKETS.has(String(value || '')) ? String(value) : 'auto'; }
function editorBucketRows(buckets,directory,executables){
  return Object.fromEntries(Object.entries(buckets||{}).flatMap(([spelling,row])=>{
    const key=normalizedUiPath(spelling),owner=typeof row?.gameDirectory==='string'?row.gameDirectory:'';
    return key&&(key===directory||executables.has(key)||owner&&normalizedUiPath(owner)===directory)
      ?[[spelling,{gameDirectory:owner,bucket:typeof row?.bucket==='string'?row.bucket:''}]]:[];
  }));
}
function editorBucketForRows(rows,directory,executable){
  const effective=rows[directory]?.bucket||rows[executable]?.bucket||Object.entries(rows).find(([spelling,row])=>{
    const key=normalizedUiPath(spelling);return (key===directory||key===executable)&&row.bucket;
  })?.[1].bucket;
  return validManualBucket(effective);
}
function editorBucketNeedsAliasRepair(draft,value){
  if(!canConfigureEditLaunch(draft?.game))return false;
  const directory=keyFor(draft.game);
  return Object.entries(draft.bucketRows).some(([spelling,row])=>row.bucket&&row.bucket!==value&&
    (normalizedUiPath(spelling)===directory||normalizedUiPath(row.gameDirectory)===directory));
}
function manualBucket(game) {
  const buckets = snapshot.config?.manualBuckets || {};
  const directoryKey = keyFor(game);
  const executableKey = normalizedUiPath(game.primaryExecutable);
  const direct = buckets[directoryKey];
  if (direct?.bucket) return validManualBucket(direct.bucket);
  const executable = buckets[executableKey];
  if (executable?.bucket) return validManualBucket(executable.bucket);
  const index=libraryPathIndex('buckets',buckets);
  if(index){
    const directory=index.get(directoryKey),executable=index.get(executableKey);
    const first=directory&&executable?(directory.order<=executable.order?directory:executable):directory||executable;
    return validManualBucket(first?.value?.bucket);
  }
  const found = Object.entries(buckets).find(([stored, value]) =>
    (normalizedUiPath(stored) === directoryKey || normalizedUiPath(stored) === executableKey) && value?.bucket);
  return validManualBucket(found?.[1]?.bucket);
}
let libraryRenderGames = null;
let libraryRenderSnapshot = null;
function mergedGames() {
  if(libraryRenderGames&&libraryRenderSnapshot===snapshot)return libraryRenderGames;
  return withLibraryPathLookups(()=>{
  const {byKey: plans, duplicateDirectories} = planMap();
  const scannedGames = snapshot.library?.games || [];
  let liveDirectories, liveExecutableCounts;
  const ownedAliasPlan = (game, executable) => {
    const aliases = game.alternateGameDirectories;
    if (!executable || isNativeSteamGame(game) || !Array.isArray(aliases) || !aliases.length) return null;
    if (!liveDirectories) {
      liveDirectories = new Set();
      liveExecutableCounts = new Map();
      for (const current of scannedGames) {
        liveDirectories.add(keyFor(current));
        const key = normalizedUiPath(current.primaryExecutable);
        liveExecutableCounts.set(key, (liveExecutableCounts.get(key) || 0) + 1);
      }
    }
    if (liveExecutableCounts.get(executable) !== 1) return null;
    let matched = null;
    for (const path of aliases) {
      if (typeof path !== 'string') continue;
      const alias = normalizedUiPath(path);
      if (!alias || liveDirectories.has(alias)) continue;
      if (duplicateDirectories.has(alias)) return null;
      const row = plans.get(`dir:${alias}`);
      if (!row || isNativeSteamGame(row) || row.steamOwnership === 'native-steam' ||
          (row.status !== 'already-in-steam' && row.status !== 'added-to-steam') ||
          normalizedUiPath(row.primaryExecutable) !== executable) continue;
      // A host-merged plan row no longer proves that a single old card was
      // observed. Only project it after a fresh, unambiguous Steam plan.
      if (Array.isArray(row.alternateGameDirectories) && row.alternateGameDirectories.length) return null;
      if (matched && matched !== row) return null;
      matched = row;
    }
    return matched;
  };
  const games=scannedGames.map(game => {
    const key = normalizedUiPath(game.primaryExecutable);
    const directoryPlan=plans.get(`dir:${keyFor(game)}`);
    // Prefer this card's directory, but never lend its old EXE identity after
    // a primary change. Legacy directory rows without an EXE remain valid;
    // EXE-only rows are a fallback, never another directory's identity.
    const currentPlan = directoryPlan && (!directoryPlan.primaryExecutable || normalizedUiPath(directoryPlan.primaryExecutable) === key) ? directoryPlan : null;
    // Only a scan-confirmed alias may reuse cached ownership. A current
    // directory row (including a conflict) must never be masked by that cache.
    const steam = currentPlan || plans.get(key) || (!directoryPlan && ownedAliasPlan(game, key)) || {};
    const storedOverride = overlayNativeCoverOverrides(game,manualOverride(game.primaryExecutable));
    const configurations = snapshot.launchConfigurations;
    const configuration = isWorkspaceRecord(configurations) ? configurations[game.primaryExecutable] : storedOverride.launchConfiguration;
    const override = configuration === storedOverride.launchConfiguration ? storedOverride : { ...storedOverride, launchConfiguration: configuration };
    const resolved = resolvedIdentity(game.primaryExecutable);
    const idCleared = override.idCleared === true;
    // Do not surface local candidates, IGDB-only IDs, or pending manual IDs
    // as a canonical Steam identity in the library list.  The editor still
    // shows the user's draft value through formalSteamAppId().
    const steamVerified = steam.steamVerificationStatus === 'steam-verified' || isSteamReady({ steam });
    const canonicalSteamId = idCleared || !steamVerified ? '' :
      (steam.steamStoreAppId || steam.storefrontAppId || steam.appId || '');
    // A confirmed or native Steam binding owns this card's identity. Keep
    // other cached candidates in the snapshot for review, never mix their
    // title/metadata into the current bound card.
    const boundSteamId = steam.nativeSteamAppId || game.nativeSteamAppId || canonicalSteamId;
    const resolvedSteamId = resolved.steamAppId || resolved.storefrontAppId || resolved.appId || '';
    const currentResolved = boundSteamId && String(boundSteamId) !== String(resolvedSteamId) ? {} : resolved;
    return { ...game, steam: { ...steam,
      ...(idCleared ? { steamStoreAppId: '', storefrontAppId: '', appId: '', canonicalAppId: '', localAppId: '', requestedAppId: '' } : {}),
      ...(canonicalSteamId ? { steamStoreAppId: canonicalSteamId, storefrontAppId: steam.storefrontAppId || canonicalSteamId, formalName: steam.formalName || currentResolved.formalName || '' } : {})
    }, override, resolvedIdentity: currentResolved };
  }).sort((a, b) => String(a.directoryName || '').localeCompare(String(b.directoryName || ''), 'zh-Hans'));
  // Preserve the first compatible EXE/AppID match in original sorted order.
  // An old EXE link cannot lend media from a contradictory confirmed AppID.
  const byExecutable=new Map(),byAppId=new Map();
  const indexGame=(game,index)=>{
    const exe=normalizedUiPath(game.primaryExecutable),appId=String(confirmedMediaAppId(game)),row={game,index,appId};
    if(!byExecutable.has(exe))byExecutable.set(exe,row);
    if(!byAppId.has(appId))byAppId.set(appId,row);
  };
  games.forEach(indexGame);
  for(const record of Object.values(snapshot.gameMedia?.entries||{})){
    if(!record||record.deleted===true||isBuiltinExcludedSteamTool(record))continue;
    const candidate=record.executable?byExecutable.get(normalizedUiPath(record.executable)):null;
    const exe=candidate&&(!record.appId||!candidate.appId||candidate.appId===String(record.appId))?candidate:null;
    const app=record.appId?byAppId.get(String(record.appId)):null;
    const match=exe&&app?(exe.index<=app.index?exe:app):exe||app;
    if(match){match.game.gameMedia=record;continue;}
    // Shared media is a wallpaper cache, not an installation inventory.
    // Historical IDs/EXEs and path-less records must not create ghost cards.
    // Keep the record intact so a later authoritative scan can reuse it.
  }return games;
  });
}
function isNativeSteamGame(game) {
  return game?.steamNative === true || game?.contentType === 'steam-native' ||
    game?.steam?.steamNative === true || game?.steam?.steamOwnership === 'native-steam' ||
    game?.steam?.status === 'steam-native';
}
function retainedNativeSteamCards(liveGames) {
  const inventory = snapshot.library;
  if (inventory?.nativeSteamInstallationUnavailable !== true || !Array.isArray(inventory.unscannedGames)) return [];
  const liveDirectories = new Set(liveGames.map(keyFor));
  const liveIds = new Set(liveGames.filter(isNativeSteamGame).map(game => String(game.nativeSteamAppId || '')));
  const cards = [];
  for (const row of inventory.unscannedGames) {
    if (row?.steamNative !== true || row.nativeSteamScanUnconfirmed !== true || typeof row.gameDirectory !== 'string') continue;
    const key = keyFor(row);
    if (!key || liveDirectories.has(key) || (row.nativeSteamAppId && liveIds.has(String(row.nativeSteamAppId)))) continue;
    liveDirectories.add(key);
    // Display only: do not attach an executable, cached AppID or editor identity.
    const name = [nativeCardManifestName(row), row.primaryProductName, row.directoryName]
      .find(value => typeof value === 'string' && value.trim());
    cards.push({gameDirectory: row.gameDirectory, directoryName: name, nativeScanUnconfirmed: true});
  }
  return cards;
}
function category(game) {
  if (isNativeSteamGame(game)) return 'native-steam';
  if (game.steam?.status === 'already-in-steam' || game.steam?.status === 'added-to-steam') return 'in-steam';
  if (steamShortcutStatusConflicted(game.steam?.status)) return 'unclassified';
  const bucket = manualBucket(game);
  if (bucket !== 'auto') return bucket;
  if (isNonGame(game)) return 'non-game';
  if (['epic','xbox'].includes(game.discoverySource) && game.status === 'ready' && game.primaryRole === 'main-game' &&
      game.primaryExecutable && game.scanComplete !== false) return 'not-in-steam';
  if (isSteamReady(game) || game.steam?.status === 'waiting-steam-verification') return 'not-in-steam';
  if (shouldPreserveWaitingCard(game)) return 'not-in-steam';
  return 'unclassified';
}
function categoryDefinition(gameOrCategory) {
  const code = typeof gameOrCategory === 'string' ? gameOrCategory : category(gameOrCategory);
  return CATEGORY_DEFINITIONS[code] || CATEGORY_DEFINITIONS.unclassified;
}
function categoryCounts(games = mergedGames()) {
  const counts = Object.fromEntries(CATEGORY_ORDER.map(code => [code, 0]));
  for (const game of games) {
    const code = category(game);
    if (Object.prototype.hasOwnProperty.call(counts, code)) counts[code] += 1;
  }
  return counts;
}
const WAITING_KEEP_STATUSES = new Set([
  'needs-minimum-artwork',
  'needs-identity-and-artwork',
  'needs-identity-confirmation',
  'needs-steam-verification',
  'waiting-steam-verification',
  'ready-to-add',
  'ready-not-selected',
  'needs-primary-confirmation'
]);
function snapshotLooksDegraded(next) {
  if (!next || typeof next !== 'object') return false;
  const source = String(next.steamPlanSource || '');
  if (source === 'local-scrape-fallback') return true;
  if (next.steamPlanError) return true;
  const items = Array.isArray(next.steamPlan?.items) ? next.steamPlan.items : [];
  return items.some(item => String(item?.steamVerificationStatus || '') === 'network-pending' ||
    String(item?.reason || '') === 'steam-verification-pending-network');
}
function shouldPreserveWaitingCard(game) {
  const keys = snapshot._preservedWaitingKeys;
  if (!Array.isArray(keys) || !keys.length) return false;
  if (!keys.includes(keyFor(game))) return false;
  const status = String(game.steam?.status || '');
  return !status || WAITING_KEEP_STATUSES.has(status);
}
function firstPopulatedTab(games) {
  const counts = categoryCounts(games);
  for (const tab of [activeTab, 'not-in-steam', 'in-steam', 'native-steam', 'unclassified', 'non-game']) {
    if (counts[tab] > 0) return tab;
  }
  return activeTab;
}
function tabContainingKeys(games, keys) {
  if (!keys || !keys.size) return '';
  const hits = {};
  for (const game of games) {
    if (!keys.has(keyFor(game))) continue;
    const code = category(game);
    hits[code] = (hits[code] || 0) + 1;
  }
  let best = '';
  let count = 0;
  for (const [code, value] of Object.entries(hits)) {
    if (value > count) {
      best = code;
      count = value;
    }
  }
  return best;
}
// Full snapshots and progress events share the same media version decision.
// Decide before replacing snapshot so an unavailable receipt is still visible.
function selectMediaDownloadDisplay(state,previousState=snapshot.mediaDownloads,dataRoot=snapshot.dataRoot,previousDataRoot=snapshot.dataRoot){
  const root=normalizedUiPath(dataRoot),sameRoot=root===normalizedUiPath(previousDataRoot);
  const retained=lastMediaDownloadDataRoot===root?lastMediaDownloadDisplay:null;
  if(!isWorkspaceRecord(state))return sameRoot?previousState:undefined;
  if(retained&&!mediaDownloadReadUnavailable(state)&&Number(state.statusRevision||0)<Number(retained.statusRevision||0))return sameRoot&&mediaDownloadReadUnavailable(previousState)?previousState:retained;
  return state;
}
function mediaDownloadReadUnavailable(state){
  return state?.checkpointReadable===false||(state?.checkpointReadable!==true&&(state?.recoveryRequired===true||['queue-recovery-required','queue-unreadable'].includes(state?.reason)));
}
let lastMediaDownloadDisplay = null;
let lastMediaDownloadDataRoot = null;
let mediaManualBusy=false;
let mediaRecoveryTimer=0;
let mediaRecoveryRequest=null;
let mediaPageClosed=false;
let mediaDownloadPaintPending=false;
let mediaDownloadPaintFrame=0;
function cancelMediaDownloadPaint(){
  if(mediaDownloadPaintFrame)cancelAnimationFrame(mediaDownloadPaintFrame);
  mediaDownloadPaintFrame=0;
}
function suspendMediaDownloadPaint(){
  cancelMediaDownloadPaint();
  const bar=document.getElementById('media-download-bar');
  if(bar&&!bar.hasAttribute('value')){mediaDownloadPaintPending=true;bar.value=0;}
  const wallpaperBar=document.querySelector('#shared-wallpaper-download-status progress');
  if(wallpaperBar&&!wallpaperBar.hasAttribute('value')){mediaDownloadPaintPending=true;wallpaperBar.value=0;}
}
function requestMediaDownloadPaint(){
  if(!mediaDownloadPaintPending||mediaDownloadPaintFrame||mediaPageClosed||!libraryRenderAllowed())return;
  mediaDownloadPaintFrame=requestAnimationFrame(()=>{mediaDownloadPaintFrame=0;if(mediaDownloadPaintPending)paintMediaDownloads();});
}
function syncMediaDownloadDisplayActivity(){
  scheduleMediaDownloadRecovery();
  if(mediaPageClosed||!libraryRenderAllowed())suspendMediaDownloadPaint();else requestMediaDownloadPaint();
}
function scheduleMediaDownloadRecovery(state=snapshot.mediaDownloads) {
  const unavailable=mediaDownloadReadUnavailable(state);
  const retained=unavailable||state&&((Number(state.remaining||0)>0)||state.catalogPending||Number(state.activeCount||0)>0);
  const enabled=unavailable||state&&(state.enabled!==false||Number(state.manualUntil||0)>Date.now());
  if(mediaPageClosed||document.hidden||!document.hasFocus()||!retained||!enabled) {
    if(mediaRecoveryTimer)clearTimeout(mediaRecoveryTimer);mediaRecoveryTimer=0;return;
  }
  if(!mediaRecoveryTimer&&!mediaRecoveryRequest)mediaRecoveryTimer=window.setTimeout(()=>{mediaRecoveryTimer=0;void recheckMediaDownloads();},20000);
}
function recheckMediaDownloads() {
  if(mediaRecoveryRequest||mediaPageClosed)return mediaRecoveryRequest||Promise.resolve();
  const epoch=silentRefreshEpoch,dataRoot=normalizedUiPath(snapshot.dataRoot);
  const request=invoke('mediaDownloadStatus',{},5000).then(state=>{
    if(!mediaPageClosed&&epoch===silentRefreshEpoch&&dataRoot===normalizedUiPath(snapshot.dataRoot))renderMediaDownloads(state);
  }).catch(()=>{}).finally(()=>{
    if(mediaRecoveryRequest!==request)return;
    mediaRecoveryRequest=null;
    scheduleMediaDownloadRecovery();
  });
  mediaRecoveryRequest=request;return request;
}
window.addEventListener('pagehide',()=>{mediaPageClosed=true;if(mediaRecoveryTimer)clearTimeout(mediaRecoveryTimer);mediaRecoveryTimer=0;suspendMediaDownloadPaint();});
window.addEventListener('pageshow',()=>{mediaPageClosed=false;syncMediaDownloadDisplayActivity();});
document.addEventListener('visibilitychange',syncMediaDownloadDisplayActivity);
window.addEventListener('focus',syncMediaDownloadDisplayActivity);
window.addEventListener('blur',syncMediaDownloadDisplayActivity);
document.getElementById('media-download-now')?.addEventListener('click',async event=>{
  if(mediaManualBusy||mediaPageClosed)return;
  const button=event.currentTarget,context=captureSteamActionContext();
  const current=()=>!mediaPageClosed&&steamActionContextCurrent(context);
  mediaManualBusy=true;
  button.disabled=true;
  try{
    const manual=Number(snapshot.mediaDownloads?.manualUntil||0)>Date.now();
    const args=manual?{expectedManualRequestId:snapshot.mediaDownloads?.manualRequestId||''}:{};
    const state=await invoke(manual?'mediaDownloadCancel':'mediaDownloadNow',args,8000);
    if(current())renderMediaDownloads(state);
  }catch(error){
    if(current())showError(error,libraryNotice);
  }finally{
    // Keep the operation serialized until it settles, even if the page retires.
    mediaManualBusy=false;
    button.disabled=false;
    if(current())void recheckMediaDownloads();
  }
});
function renderMediaDownloads(state = snapshot.mediaDownloads, options = {}) {
  const dataRoot=normalizedUiPath(snapshot.dataRoot);
  if(lastMediaDownloadDataRoot!==dataRoot){lastMediaDownloadDisplay=null;lastMediaDownloadDataRoot=dataRoot;}
  state=selectMediaDownloadDisplay(state);
  const unavailable=mediaDownloadReadUnavailable(state);
  const previousCompleted=lastMediaDownloadDisplay?.completed;
  if (state) {if(!unavailable)lastMediaDownloadDisplay=state;snapshot.mediaDownloads=state;}
  scheduleMediaDownloadRecovery(state);
  if(!unavailable&&options.currentSnapshot!==true&&previousCompleted!=null&&Number(state?.completed||0)!==Number(previousCompleted))scheduleSilentRefresh();
  mediaDownloadPaintPending=true;
  if(mediaPageClosed||!libraryRenderAllowed()){suspendMediaDownloadPaint();return;}
  if(options.defer===true){requestMediaDownloadPaint();return;}
  cancelMediaDownloadPaint();paintMediaDownloads();
}
function accelerationWaitCount(state){
  const count=state.waitingForAcceleration;
  return Number.isSafeInteger(count)&&count>0&&Number.isSafeInteger(state.unavailable)&&
    count<=state.unavailable&&state.unavailable<=state.completed?count:0;
}
function paintMediaDownloads(){
  if(mediaPageClosed||!libraryRenderAllowed())return;
  mediaDownloadPaintPending=false;
  const state=snapshot.mediaDownloads;
  renderSharedWallpaperDownloadStatus();
  const wrap = document.getElementById('media-download-progress');
  if (!wrap) return;
  const known = state && typeof state === 'object';
  if(wrap.classList.contains('hidden')===Boolean(known))wrap.classList.toggle('hidden', !known);
  if (!known) return;
  const pauses = {'game-running':'游戏运行中，后台下载已暂停','battery-saver':'节电模式下暂停后台下载','low-battery':'低电量，后台下载已暂停','capacity-unavailable':'正在检查下载条件'};
  const resources={'startup-protection':'启动保护：前 30 秒不自动下载','on-battery':'电池模式，自动下载已停止','power-unknown':'正在确认供电，暂不自动下载','cpu-unknown':'正在检测 CPU 负载','cpu-busy':`CPU 占用超过 ${state.cpuThreshold || 15}%，自动下载已暂停`,'cpu-recovering':'CPU 负载下降，稳定后继续下载'};
  const manual=Number(state.manualUntil||0)>Date.now();const nowButton=document.getElementById('media-download-now');if(nowButton){const text=manual?'停止本轮补齐':'立即补齐壁纸',title='本轮忽略 CPU 和游戏暂停；电池、启动与磁盘保护保留';if(nowButton.textContent!==libraryText(text))nowButton.textContent=libraryText(text);if(nowButton.title!==libraryText(title))nowButton.title=libraryText(title);}
  const active = ['starting','identifying','resolving','downloading','publishing'].includes(state.phase);
  const resourcePause=manual&&['cpu-busy','cpu-unknown','cpu-recovering'].includes(state.resourcePauseReason||'')?'':state.resourcePauseReason;
  const count = manual&&state.manualTotal>0?`${state.manualCompleted||0} / ${state.manualTotal}`:`${state.completed || 0} / ${state.total || 0}`;
  const reason=state.pendingReason||state.reason||'';
  const failureReason=wallpaperCapacityDetail(reason)||(/automatic-.*budget-exhausted/.test(reason)?'该游戏已用尽自动尝试预算，已跳过；可手动重试':/media-size-invalid/.test(reason)?'视频超过单文件限制，已尝试较低清晰度':/store-unavailable/.test(reason)?'商店资料暂不可用，本轮已跳过':/not-game-or-no-video|no-dynamic-video/.test(reason)?'该条目暂无动态素材，本轮已跳过':/cache-owned-or-deferred/.test(reason)?'素材正由其他任务处理，等待归还后继续':/identity-helper-unavailable/.test(reason)?'识别组件暂不可用，组件恢复后重新识别':/identity-target-unavailable/.test(reason)?'游戏路径暂不可用，文件恢复后重新识别':/identity-worker-unavailable/.test(reason)?'识别组件或游戏路径不可用，恢复后重新识别':/video-selection-expired/.test(reason)?'所选视频已失效，请重新搜索；原壁纸已保留':/staging-budget-full/.test(reason)?'下载暂存空间已满，等待腾出空间后继续':/storage-unavailable|data-root-unwritable|media-write|media-publish/.test(reason)?'存储暂不可用，等待恢复后继续下载':/video-incomplete|video-structure|slot-container/.test(reason)?'素材格式异常，保留原壁纸并等待重试':/upgrade-required/.test(reason)?'游戏库下载组件待更新':/worker-stalled/.test(reason)?'下载无进展，已退出并等待重试':/task-timeout|task-time-budget/.test(reason)?'单项下载超时，已退出并等待重试':/session-timeout/.test(reason)?'本批下载已达时限，保存队列后继续':/network|http|truncated|download-failed/.test(reason)?'网络下载中断，等待自动重试':/worker-exited/.test(reason)?'下载进程异常退出，等待自动恢复':/launch|job-|resume-failed/.test(reason)?'下载进程启动失败，等待自动恢复':'');
  const waiting=Number(state.nextDueAt||0)>Date.now()&&!state.workerPid&&!state.activeCount;
  const preparing=Number(state.inventoryAwaitUntil||0)>Date.now()&&state.inventoryReadyId!==state.inventoryRequestId;
  const waitingLabel=`${manual?'手动补齐':'后台下载'}等待重试 · ${failureReason||'本轮剩余任务暂不可用'} · 约 ${Math.max(1,Math.ceil((Number(state.nextDueAt)-Date.now())/1000))} 秒后复查 · ${count}`;
  const drained=!manual&&!active&&!state.workerPid&&!state.activeCount&&!state.catalogPending&&!preparing&&!waiting&&
    !state.failed&&state.remaining===0&&state.total>0&&state.completed===state.total;
  const recovering=drained?accelerationWaitCount(state):0;
  const skipped=(state.unavailable||0)-recovering;
  const completedLabel=recovering?`${recovering} 个等待加速恢复${skipped?` · ${skipped} 个已跳过`:''}`:
    `本轮已处理 · ${count}${skipped ? ` · ${skipped} 个已跳过，不影响其他游戏` : ''}`;
  // A resource gate can mark even a drained native queue as paused.
  const completedQueue=recovering?!resourcePause&&!state.pauseReason:
    drained&&(['pending','completed'].includes(state.phase)||(state.phase==='paused'&&state.nextDueAt===-1));
  const idleLabel=preparing||state.catalogPending ? '正在准备本轮队列' : drained ? completedLabel : state.total ? `壁纸等待下载 · ${count}` : '等待补齐动态壁纸';
  const label = mediaDownloadReadUnavailable(state) ? '壁纸下载状态暂不可读，等待恢复' : state.enabled === false&&!manual ? '壁纸后台下载已关闭'+(failureReason?' · '+failureReason:'') : completedQueue ? completedLabel : resourcePause ? resources[resourcePause] || wallpaperCapacityDetail(resourcePause) || '后台下载等待恢复' : state.pauseReason&&!(manual&&(state.pauseReason==='game-running'||state.manualSelectedCacheOverride===true&&automaticWallpaperCachePause(state.pauseReason))) ? (wallpaperCapacityDetail(state.pauseReason) || pauses[state.pauseReason] || '壁纸后台下载已暂停，条件恢复后继续')+(/video-selection-expired/.test(state.reason||'')?' · '+failureReason:'') : waiting ? waitingLabel : manual ? `手动补齐中 · ${state.current?.name||(preparing?'正在准备本轮队列':failureReason||'等待下载进程接入')}${preparing&&!active?'':` · ${count}`}` : active ? `${state.activeCount > 1 ? `正在下载 ${state.activeCount} 个` : state.current?.name || '正在准备壁纸'}${state.resumedBytes ? ' · 断点续传' : ''} · ${count}${state.totalBytes ? ` · ${Math.min(100,Math.floor((state.bytes || 0)*100/state.totalBytes))}%` : ''}` : ['deferred','paused'].includes(state.phase) ? `${failureReason || '壁纸后台下载等待恢复'} · ${count}` : idleLabel;
  const labelNode=document.getElementById('media-download-label');
  const steamWait=reason==='media-steam-facts-unavailable'&&!active&&!preparing&&!drained&&
    !mediaDownloadReadUnavailable(state)&&state.remaining>0&&(manual||state.enabled!==false);
  const steamHint=steamWait?'请打开 Steam 并登录添加游戏的账号，验证后自动继续':'';
  const displayLabel=(steamWait&&!resourcePause&&!state.pauseReason
    ? `${manual?'手动补齐':'后台下载'} · ${steamHint} · ${count}`
    : label+(steamHint?' · '+steamHint:''))+(state.checkpointReadable===true&&state.recoveryRequired===true?' · 部分历史记录待确认':'');
  if(labelNode.textContent!==libraryText(displayLabel))labelNode.textContent=libraryText(displayLabel);
  const bar = document.getElementById('media-download-bar');
  const retained=lastMediaDownloadDataRoot===normalizedUiPath(snapshot.dataRoot)?lastMediaDownloadDisplay:null;
  const progressState=mediaDownloadReadUnavailable(state)&&retained?retained:state;
  const maximum=progressState.totalBytes||progressState.total||1;
  if(bar.max!==Number(maximum))bar.max=maximum;
  if (manual&&preparing&&!active&&!resourcePause&&(!state.pauseReason||state.pauseReason==='game-running') || active&&!state.totalBytes) {if(bar.hasAttribute('value'))bar.removeAttribute('value');}
  else {const value=progressState.totalBytes?progressState.bytes||0:(progressState.completed||0)-accelerationWaitCount(progressState);if(!bar.hasAttribute('value')||bar.value!==Number(value))bar.value=value;}
}

function syncOpenEditorMedia(){
  const game=selectedActionGame,current=game?.gameMedia;
  if(!current?.key||editDraft?.game!==game||editDraft.mediaDataRoot!==normalizedUiPath(snapshot.dataRoot)||$('#edit-modal').classList.contains('hidden'))return;
  const next=snapshot.gameMedia?.entries?.[current.key];
  if(next?.key!==current.key||next.deleted||Number(next.appId||0)!==Number(current.appId||0)||!Number.isSafeInteger(Number(next.bindingRevision))||Number(next.bindingRevision)<=Number(current.bindingRevision||0))return;
  const key=keyFor(game),executable=normalizedUiPath(game.primaryExecutable||'');
  if(game.mediaOnly?game.mediaKey!==current.key:!(snapshot.library?.games||[]).some(row=>keyFor(row)===key&&normalizedUiPath(row.primaryExecutable||'')===executable))return;
  // Only media advances. Keep the existing draft, its unsaved fields and focus.
  game.gameMedia=next;editorArtworkRenderPending=true;
  const queued=sharedWallpaperPendingPlayback.get(key),owner=queued?.owner;
  if(owner&&owner.executable===executable&&owner.dataRoot===editDraft.mediaDataRoot)advanceWallpaperPlayback(queued,next);
}
function applyLibrarySnapshot(next, options = {}) {
  if (!next || typeof next !== 'object') return;
  const previousDataRoot=snapshot.dataRoot;
  const rootChanged=typeof next.dataRoot==='string'&&normalizedUiPath(next.dataRoot)!==normalizedUiPath(previousDataRoot);
  if(rootChanged){
    libraryPlaybackFeedback=null;
    retireSteamRuntimeFeedback();
    if(identitySearchOwner)retireIdentitySearch();
  }
  const preserveWaiting = !rootChanged&&(options.preserveWaiting === true || snapshotLooksDegraded(next));
  const previousTab = activeTab;
  const previousGames = mergedGames();
  const previousVisibleKeys = new Set(previousGames.filter(game => category(game) === previousTab).map(keyFor));
  const previousWaitingKeys = previousGames.filter(game => category(game) === 'not-in-steam').map(keyFor);
  const previousMediaDownloads=snapshot.mediaDownloads;
  const openEditor=selectedActionGame&&!$('#edit-modal').classList.contains('hidden')?selectedActionGame:null;
  const priorEditorSteamStatus=openEditor?editorSteamPlanStatus(openEditor):undefined;
  const priorEditorMembership=openEditor?editorSteamMembership():undefined;
  const priorEditorMissingArtwork=openEditor?editorMissingSteamArtwork():undefined;
  snapshot = options.normalized === true ? preserveNewerEditorMedia(next) : normalizeWorkspaceSnapshot(next, snapshot);
  snapshot.mediaDownloads=selectMediaDownloadDisplay(snapshot.mediaDownloads,previousMediaDownloads,snapshot.dataRoot,previousDataRoot);
  if(rootChanged)delete snapshot._preservedWaitingKeys;
  syncOpenEditorMedia();
  if(openEditor&&(priorEditorSteamStatus!==editorSteamPlanStatus(openEditor)||priorEditorMembership!==editorSteamMembership()||priorEditorMissingArtwork!==editorMissingSteamArtwork()||rootChanged)){
    if(options.deferRender===true||!libraryRenderAllowed()){cardOperationPending=true;cardOperationEditorPending=true;}
    else renderEditorOperationState();
  }
  renderMediaDownloads(snapshot.mediaDownloads,{currentSnapshot:true,defer:options.deferRender===true});
  if (preserveWaiting && previousWaitingKeys.length) snapshot._preservedWaitingKeys = previousWaitingKeys;
  const games = mergedGames();
  const visible = games.filter(game => category(game) === activeTab && librarySidebarMatches(game));
  const retainedVisible = activeTab === 'native-steam' && retainedNativeSteamCards(games).some(librarySidebarMatches);
  if (visible.length === 0 && !retainedVisible && games.length > 0) {
    const switched = tabContainingKeys(games, previousVisibleKeys) || firstPopulatedTab(games);
    if (switched && switched !== activeTab) {
      activeTab = switched;
      const label = CATEGORY_DEFINITIONS[switched]?.label || switched;
      if (options.deferRender !== true && !$('#library-view').classList.contains('hidden')) {
        showNotice(`当前页暂无项目，已切换到「${label}」。`, false, libraryNotice);
      }
    }
  }
  if (options.deferRender !== true) {
    renderEntry();
    if (!$('#library-view').classList.contains('hidden')) renderLibrary();
  }
}
function selectedReadyCount() { const selected = new Set(selectedCommitDirectories()); return mergedGames().filter(game => category(game) === activeTab && selected.has(keyFor(game))).length; }
function confirmedBatchSteamCards() {
  const cards=new Map();
  if(snapshot.readOnly||snapshot.steamPlanReadPending||snapshot.steamPlanError!=null||
    snapshot.steamPlan?.ownershipConfirmed===false||snapshot.steamPlanSource==='local-scrape-fallback'||
    snapshot.steamAccounts?.steamStatus==='error'||snapshot.dataValidationWarnings?.includes('steamPlan.items'))return cards;
  const scanned=new Map((snapshot.library?.games||[]).map(game=>[keyFor(game),game]));
  for(const row of snapshot.steamPlan?.items||[]){
    const key=keyFor(row),game=scanned.get(key),exe=normalizedUiPath(row.primaryExecutable);
    if(!key||!exe||!game||normalizedUiPath(game.primaryExecutable)!==exe||isNativeSteamGame(game)||
      isNativeSteamGame(row)||row.steamOwnership==='native-steam'||!['already-in-steam','added-to-steam'].includes(row.status))continue;
    cards.set(key,JSON.stringify([exe,snapshot.steamPlan.accountId||'',normalizedUiPath(row.gridDirectory),row.shortAppId||'',row.longAppId||'']));
  }
  return cards;
}
function selectedConfirmedBatchSteamCards() {
  const confirmed=confirmedBatchSteamCards();
  return new Map(selectedVisibleSteamDirectories().filter(key=>confirmed.has(key)).map(key=>[key,confirmed.get(key)]));
}
function batchSteamCardsCurrent(captured) {
  const confirmed=confirmedBatchSteamCards();
  return [...captured].every(([key,identity])=>confirmed.get(key)===identity);
}
function formatCount(value) { const count = Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0; return libraryText('[' + count + '个]'); }
function formatSelectedCount(value) { const count = Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0; return libraryText('[已选' + count + '个]'); }
function pageSelectable(game, page = activeTab) { if(game?.mediaOnly||steamShortcutStatusConflicted(game?.steam?.status))return false; const itemCategory = category(game); if (itemCategory !== page || page === 'native-steam') return false; return true; }
function pageSelectionKeys(page = activeTab) {
  if (page === 'not-in-steam') return new Set(selectedGameDirectories === null ? defaultSelectedDirectories() : selectedGameDirectories);
  if (page === 'in-steam') return new Set(selectedSteamDirectories === null ? defaultSelectedSteamDirectories() : selectedSteamDirectories);
  return new Set(selectedCategoryDirectories[page] || []);
}
function defaultPageKeys(page = activeTab) { return mergedGames().filter(game => pageSelectable(game, page) && librarySidebarMatches(game)).map(keyFor); }
function storePageSelection(page, selected, all) {
  // Hidden or removed selections can have the same count as the visible
  // page. Only an exact match may become the default select-all state.
  const allSelected = selected.size === all.length && all.every(key => selected.has(key));
  if (page === 'not-in-steam') selectedGameDirectories = allSelected ? null : selected;
  else if (page === 'in-steam') selectedSteamDirectories = allSelected ? null : selected;
  else selectedCategoryDirectories[page] = selected;
}
function selectedPageCount(page = activeTab) { const selected = pageSelectionKeys(page); return mergedGames().filter(game => pageSelectable(game, page) && selected.has(keyFor(game)) && librarySidebarMatches(game)).length; }
function isPageSelected(game) { if(!pageSelectable(game))return false;const selected=activeTab==='not-in-steam'?selectedGameDirectories:activeTab==='in-steam'?selectedSteamDirectories:selectedCategoryDirectories[activeTab];return selected===null||selected?.has(keyFor(game))===true; }

function statusLabel(game) {
  if (steamShortcutStatusConflicted(game.steam?.status)) return ['Steam 卡片冲突', 'warn'];
  const definition = categoryDefinition(game);
  return [definition.label, definition.tone];
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' })[char]); }
function initials(name) { const parts = String(name || '?').trim().split(/[\s\-_]+/).filter(Boolean); return (parts.length > 1 ? parts.slice(0, 2).map(x => x[0]).join('') : parts[0]?.slice(0, 2) || '?').toUpperCase(); }
function manualArtworkPriority(game) { const override = game?.override || {}; const policy = override.artworkProtection || {}; return Boolean(override.cover || override.long || override.wallpaper || policy.cover === 'manual' || policy.cover === 'deleted' || policy.long === 'manual' || policy.long === 'deleted' || policy.wallpaper === 'manual' || policy.wallpaper === 'deleted'); }
function artworkMarkup(game, name) { const previewUrl = artworkPreviewUrl(artworkEntry(game, 'cover')); return previewUrl ? `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(name)} 封面" loading="lazy">` : escapeHtml(initials(name)); }
function scrapeStatusFor(game) {
  if (isNativeSteamGame(game)) return null;
  const executable = normalizedUiPath(game?.primaryExecutable || '');
  if (!executable) return null;
  const items = snapshot.scrape?.items;
  if(!items)return null;
  const direct = items[executable] || items[String(game.primaryExecutable || '').toLocaleLowerCase()];
  if (direct) return direct;
  const index=libraryPathIndex('scrape',items);
  if(index)return index.get(executable)?.value||null;
  const found = Object.entries(items).find(([key, value]) => normalizedUiPath(key) === executable);
  return found?.[1] || null;
}
function scrapeBadgeMarkup(game) { const item = scrapeStatusFor(game); if (!item) return ''; if (item.status === 'loading') return '<span class="scrape-inline loading"><i></i>正在联网补齐</span>'; if (item.status === 'queued') return '<span class="scrape-inline queued">排队中</span>'; if (item.status === 'failed') return '<span class="scrape-inline failed">网络失败，可稍后重试</span>'; return ''; }
function applyScrapeCardState(card, gameOrExecutable) {
  if (card.dataset.nativeScanUnconfirmed === 'true') return;
  const game = typeof gameOrExecutable === 'string'
    ? { primaryExecutable: gameOrExecutable }
    : gameOrExecutable;
  const operation=activeCardOperation(card.dataset.directory||keyFor(game));
  const item = operation?{status:['queued','running'].includes(operation.phase)?operation.phase==='running'?'loading':'queued':operation.phase}:scrapeStatusFor(game);
  const active = item?.status === 'queued' || item?.status === 'loading';
  const loading = item?.status === 'loading';
  if(card.classList.contains('scrape-active')!==active)card.classList.toggle('scrape-active',active);
  if(card.classList.contains('scrape-loading')!==loading)card.classList.toggle('scrape-loading',loading);
  const busy=active?'true':'false',status=item?.status||'';
  if(card.getAttribute('aria-busy')!==busy)card.setAttribute('aria-busy',busy);
  if(card.dataset.scrapeStatus!==status)card.dataset.scrapeStatus=status;
  const overlay = card.querySelector('.game-card-scrape-overlay');
  if (overlay) {
    const label = overlay.querySelector('.game-card-scrape-label');
    const text=operation?.label||(loading?'正在刮削':'等待刮削'),title=operation?.error||operation?.label||'';
    if(label&&label.textContent!==libraryText(text))label.textContent=libraryText(text);
    if(overlay.title!==libraryText(title))overlay.title=libraryText(title);
    const terminal=operation?.phase==='failed'||operation?.phase==='completed';
    const style=(node,key,value)=>{if(node&&node.style[key]!==value)node.style[key]=value;};
    style(overlay,'display',terminal?'grid':'');style(overlay,'opacity',terminal?'1':'');
    style(overlay,'visibility',terminal?'visible':'');style(overlay,'pointerEvents',terminal?'none':'');
    style(overlay.querySelector('.spinner'),'display',terminal?'none':'');
  }
}
function syncScrapeCardStates() {
  return withLibraryPathLookups(()=>libraryCards().forEach(card => applyScrapeCardState(card, card.dataset.executable || '')));
}

function renderEntry() {
  return withLibraryPathLookups(()=>{
  const games = mergedGames();
  const counts = categoryCounts(games);
  $('#entry-summary').innerHTML = CATEGORY_ORDER.map(code => {
    const definition = categoryDefinition(code);
    return '<div data-category="' + code + '"><strong>' + formatCount(counts[code]) + '</strong><span>' + definition.label + '</span></div>';
  }).join('');
  $('#entry-summary')?.setAttribute('aria-label', libraryText('游戏库分类统计：等待加入、已加入、需处理、不加入'));
  if ($('#entry-view') && !$('#entry-view').classList.contains('hidden') && !document.querySelector('.modal:not(.hidden)')) {
    requestAnimationFrame(() => { if (!document.querySelector('.modal:not(.hidden)') && !$('#entry-view').contains(document.activeElement)) $('#open-library-button')?.focus(); });
  }
  });
}
function closeLibraryMenuPanels(except = '') {
  for (const id of ['directory-settings-panel', 'manual-game-panel']) {
    if (id === except) continue;
    const panel = $('#' + id);
    if (panel) panel.classList.add('hidden');
  }
  $('#directory-settings-toggle')?.setAttribute('aria-expanded', String(!$('#directory-settings-panel')?.classList.contains('hidden')));
  $('#manual-game-settings-toggle')?.setAttribute('aria-expanded', String(!$('#manual-game-panel')?.classList.contains('hidden')));
}
function openLibraryMenuPanel(target) {
  const localPanel = target?.closest?.('.menu-popover-panel:not(.hidden)');
  return localPanel || $('#library-view .menu-popover-panel:not(.hidden)');
}
function closeLibraryMenuAtBoundary(target) {
  if ($('#library-view')?.classList.contains('hidden')) return;
  const openPanel = openLibraryMenuPanel(document);
  if (!openPanel) return;
  const targetElement = target instanceof Element ? target : null;
  const targetOwner = targetElement?.closest?.('.menu-popover');
  const openOwner = openPanel.closest('.menu-popover');
  // Keep the current menu interactive. Any pointer/click/focus that lands on
  // another toolbar item or on the page is a boundary action and must dismiss
  // the menu immediately, including synthetic clicks from the gamepad router.
  if (targetOwner !== openOwner) {
    const nextPanel = targetOwner?.querySelector?.('.menu-popover-panel');
    closeLibraryMenuPanels(nextPanel?.id || '');
  }
}
document.addEventListener('pointerdown', event => closeLibraryMenuAtBoundary(event.target), true);
document.addEventListener('click', event => closeLibraryMenuAtBoundary(event.target), true);
document.addEventListener('focusin', event => closeLibraryMenuAtBoundary(event.target), true);
function renderRoots() {
  const rawRoots = snapshot.config?.roots ?? snapshot.config?.libraryRoots ?? snapshot.library?.roots ?? [];
  const roots = Array.isArray(rawRoots) ? rawRoots : (rawRoots ? [rawRoots] : []);
  $('#root-count').innerHTML = `<b class="count-value">${formatCount(roots.length)}</b>`;
  const directoryPanel = $('#directory-settings-panel');
  const directoryToggle = $('#directory-settings-toggle');
  if (directoryPanel && directoryToggle) directoryToggle.setAttribute('aria-expanded', String(!directoryPanel.classList.contains('hidden')));
  const list = $('#root-list'); list.replaceChildren();
  for (const root of roots) { const row = document.createElement('div'); row.className = 'root-row'; row.innerHTML = `<code>${escapeHtml(root)}</code><button class="mini-button danger">${libraryText('移除')}</button>`; row.querySelector('button').addEventListener('click', () => removeScanRoot(root)); list.appendChild(row); }
  // Keep the native directory picker as the only authority for new roots.
  const locations = snapshot.library?.epicLocations;
  if (Array.isArray(locations)) for (const path of locations) {
    if (typeof path !== 'string' || !path || roots.some(root => normalizedUiPath(root) === normalizedUiPath(path))) continue;
    const row = document.createElement('div');
    row.className = 'root-row';
    const label = document.createElement('code');
    label.textContent = libraryText('发现 Epic 安装位置，是否扫描此目录？ ' + path);
    const button = document.createElement('button');
    button.className = 'mini-button';
    button.textContent = libraryText('选择目录');
    button.addEventListener('click', () => pickAndAddLibraryPath($('#pick-root-button'), 'sources',
      'pickDirectory', 'addRoot', '正在添加扫描目录', '扫描目录已保存。', false, path));
    row.append(label, button);
    list.appendChild(row);
  }
  renderManualGameDirectories();
}
async function removeScanRoot(root) {
  const context=captureSteamActionContext(),key=normalizedUiPath(root);
  const current=()=>steamActionContextCurrent(context)&&librarySidebarState()?.page==='sources'&&
    !$('#directory-settings-panel').classList.contains('hidden');
  let intent=null;
  const onUserAccept=()=>{
    const sequence=++libraryScanRootRemovalSequence;
    if(context.dataRoot&&libraryInteractionMessage('libraryScanRootRemovalFeedback',{sequence,committed:false}))
      libraryScanRootRemovalFeedback=intent={sequence,context,key};
  };
  try{
    if(!await askConfirm('移除扫描目录', `停止扫描此目录？\n${root}\n\n不会删除游戏文件。`, '移除', {current,onUserAccept})||!current())return;
    await runBusy('removeRoot','正在移除扫描目录',root,{path:root},'',result=>{
      if(!intent||libraryScanRootRemovalFeedback!==intent)return;
      libraryScanRootRemovalFeedback=null;
      if(!current()||!libraryRenderAllowed()||activeWorkspaceModal()!==busy||cancelInFlight||
         normalizedUiPath(result.dataRoot)!==intent.context.dataRoot||normalizedUiPath(result.scanRootChange.path)!==intent.key||
         result.scanRootChange.changed!==true)return;
      libraryInteractionMessage('libraryScanRootRemovalFeedback',{sequence:intent.sequence,committed:true});
    });
  }finally{if(intent&&libraryScanRootRemovalFeedback===intent)libraryScanRootRemovalFeedback=null;}
}
function createLibraryGameRemovalFeedback(context,originCurrent) {
  const page=librarySidebarState()?.page;
  const intent={context,current:()=>librarySidebarState()?.page===page&&originCurrent(),sequence:0,owner:null,
    accept(){
      intent.retire();
      if(!context.dataRoot||!intent.current())return;
      const sequence=++libraryGameRemovalSequence;
      if(libraryInteractionMessage('libraryGameRemovalFeedback',{sequence,committed:false})){
        intent.sequence=sequence;libraryGameRemovalFeedback=intent;
      }
    },
    retire(){if(libraryGameRemovalFeedback===intent)libraryGameRemovalFeedback=null;}
  };
  return intent;
}

function finishLibraryGameRemovalFeedback(message) {
  const intent=libraryGameRemovalFeedback;
  if(!intent?.owner||message.sequence!==intent.sequence||typeof message.dataRoot!=='string'||
     normalizedUiPath(message.dataRoot)!==intent.context.dataRoot)return;
  intent.retire();
  if(busyOwner!==intent.owner||cancelInFlight||!intent.current()||!steamActionContextCurrent(intent.context)||
     !libraryRenderAllowed()||activeWorkspaceModal()!==busy)return;
  libraryInteractionMessage('libraryGameRemovalFeedback',{sequence:intent.sequence,committed:true});
}

function renderManualGameDirectories() {
  const list = $('#manual-game-list');
  if (!list) return;
  list.replaceChildren();
  const raw = snapshot.config?.manualGameDirectories;
  const entries = Array.isArray(raw) ? raw : [];
  const directories = entries.map(item => typeof item === 'string' ? item : (item?.path || item?.gameDirectory || '')).filter(Boolean);
  $('#manual-count').innerHTML = `<b class="count-value">${formatCount(directories.length)}</b>`;
  if (!directories.length) {
    const empty = document.createElement('p'); empty.className = 'manual-game-empty'; empty.textContent = libraryText('暂无单独添加的游戏'); list.appendChild(empty); return;
  }
  for (const directory of directories) {
    const row = document.createElement('div'); row.className = 'root-row manual-game-row';
    row.innerHTML = `<code title="${escapeHtml(directory)}">${escapeHtml(directory)}</code><button class="mini-button danger" type="button">${libraryText('删除')}</button>`;
    row.querySelector('button').disabled = Boolean(snapshot.readOnly || snapshot.steamWriteViewUnavailable);
    row.querySelector('button').addEventListener('click', async () => {
      const context = captureSteamActionContext();
      const game = mergedGames().find(item => keyFor(item) === normalizedUiPath(directory));
      const current = () => steamActionContextCurrent(context) && !snapshot.readOnly && !snapshot.steamWriteViewUnavailable &&
        Array.isArray(snapshot.config?.manualGameDirectories) && snapshot.config.manualGameDirectories.some(item =>
          normalizedUiPath(typeof item === 'string' ? item : (item?.path || item?.gameDirectory)) === normalizedUiPath(directory));
      const canCombine = () => current() && canCombineRecordAndSteamRemoval(game, false);
      const joined = canCombine();
      const feedback = createLibraryGameRemovalFeedback(context,()=>steamActionContextCurrent(context));
      try {
      const choice = await askConfirm('删除单独添加的游戏', `${directory}\n\n${joined ? '也可以移除各 Steam 账户里与此游戏匹配的非 Steam 快捷方式。Steam 正在运行时会另行确认退出。\n' : ''}不会删除游戏文件。`,
        joined ? '仅从游戏库移除' : '删除', { current, alternativeLabel: joined ? '同时从 Steam 移除' : '',onUserAccept:feedback.accept });
      if (!choice || !current()) return;
      const together = choice === 'alternative';
      const args = { gameDirectory: directory };
      if (together) {
        if (!canCombine()) return;
        try {
          const authorization = await confirmCombinedRemovalSteamExit(canCombine,feedback);
          if (!authorization || !canCombine()) return;
          Object.assign(args, authorization, {removeSteamShortcut:true,expectedPrimaryExecutable:game.primaryExecutable});
        } catch (error) {
          if (current()) showSteamRemovalNotice(error?.message || String(error), true, context.dataRoot);
          return;
        }
      }
      await runBusy('removeGame', together ? '正在移除游戏和 Steam 快捷方式' : '正在删除单独添加的游戏', directory, args,
        together ? '游戏库记录与对应的 Steam 快捷方式已移除。' : '单独添加的游戏已移除。',undefined,feedback);
      } finally { feedback.retire(); }
    });
    list.appendChild(row);
  }
}
let steamInstallPromptStatus = '';
let steamInstallPromptOwner = null;
function offerSteamWebsite(status) {
  // A missing userdata directory does not mean Steam is signed out, and
  // reinstalling an already installed client cannot fix a stale account scan.
  if (status !== 'not-installed' ||
      (steamInstallPromptStatus === status && steamActionContextCurrent(steamInstallPromptOwner))) return;
  const owner = captureSteamActionContext();
  const current = () => steamActionContextCurrent(owner) &&
    !steamActionContextCurrent(steamAccountRequestOwner) && currentSteamAccountDiscovery()?.steamStatus === 'not-installed';
  steamInstallPromptStatus = status;
  steamInstallPromptOwner = owner;
  window.setTimeout(async () => {
    if (!current()) return;
    if (!await askConfirm('未检测到 Steam', '当前设备未检测到 Steam。打开 Steam 官方页面下载安装后，再返回这里检测。', '打开 Steam 官网', {current}) || !current()) return;
    try { await invoke('openSteamWebsite'); }
    catch (error) { showError(error, libraryNotice); }
  }, 0);
}
function validateSteamAccountDiscovery(result) {
  if (isWorkspaceRecord(result) && result.readOnly === true && isWorkspaceRecord(result.dataRootReadiness)) {
    const reason = result.dataRootReadiness.reason;
    throw new Error(reason === 'missing-root-record'
      ? '游戏库数据目录尚未初始化，Steam 账户尚未检测。请重新打开游戏库重试。'
      : '游戏库数据目录暂为只读，Steam 账户尚未检测。请检查目录状态后重新打开游戏库。');
  }
  if (!isWorkspaceRecord(result) || !Array.isArray(result.accounts)
      || !['ready', 'not-installed', 'installed-no-account', 'error'].includes(result.steamStatus)
      || result.accounts.some(account => !isWorkspaceRecord(account)
        || typeof account.accountId !== 'string' || !account.accountId.trim())
      || (result.steamStatus === 'ready') !== (result.accounts.length > 0)) {
    throw new Error('Steam 账户检测结果无效，请重新检测。');
  }
  return result;
}
function refreshSteamAccountDiscovery(force = false) {
  if (silentRefreshClosed) return Promise.resolve(null);
  if (steamAccountRequest && steamActionContextCurrent(steamAccountRequestOwner)) return steamAccountRequest;
  const cached = currentSteamAccountDiscovery();
  if (!force && cached && Date.now() - steamAccountLastCheck < STEAM_ACCOUNT_RECHECK_MS) {
    return Promise.resolve(cached);
  }
  const owner = captureSteamActionContext();
  const current = () => steamAccountRequest === request && steamActionContextCurrent(owner);
  const request = Promise.resolve().then(() => current() ? invoke('steamAccounts') : null).then(result => {
    if (!current()) return null;
    steamAccountDiscovery = validateSteamAccountDiscovery(result);
    steamAccountDiscoveryOwner = owner;
    snapshot.steamAccounts = steamAccountDiscovery;
    ensureSteamTarget();
    return steamAccountDiscovery;
  }).catch(error => {
    if (!current()) return null;
    steamAccountDiscoveryOwner = owner;
    steamAccountDiscovery = {
      accounts: [], steamStatus: 'error',
      error: error?.message || 'Steam 账户检测失败，请重新检测。'
    };
    return steamAccountDiscovery;
  }).finally(() => {
    if (steamAccountRequest !== request) return;
    steamAccountRequest = null;
    steamAccountRequestOwner = null;
    if (!steamActionContextCurrent(owner)) return;
    steamAccountLastCheck = Date.now();
    renderSteamTarget();
  });
  steamAccountRequest = request;
  steamAccountRequestOwner = owner;
  renderSteamTarget();
  return request;
}
function captureSteamClient(result) {
  const client = result?.steamClient;
  if (!client || typeof client !== 'object' || Array.isArray(client)) return null;
  const fields = ['pid', 'birth', 'powerGeneration', 'powerSequence', 'powerSerial'];
  if (Object.keys(client).length !== fields.length || !fields.every(key => Object.prototype.hasOwnProperty.call(client, key))) return null;
  if (!Number.isInteger(client.pid) || client.pid <= 0 || client.pid > 0xffffffff) return null;
  const uint64 = (value, positive) => typeof value === 'string' && value.length <= 20 &&
    /^(0|[1-9][0-9]*)$/.test(value) && (!positive || value !== '0') &&
    (value.length < 20 || value <= '18446744073709551615');
  if (!uint64(client.birth, true) || !uint64(client.powerGeneration, true) ||
      !uint64(client.powerSequence, false) || !uint64(client.powerSerial, false)) return null;
  // These are expected Native facts, never an authority or a new power clock.
  return Object.freeze({ pid: client.pid, birth: client.birth, powerGeneration: client.powerGeneration,
    powerSequence: client.powerSequence, powerSerial: client.powerSerial });
}
function steamClientCurrent(expected) {
  const current = captureSteamClient(steamRuntimeState);
  return Boolean(expected && current && steamRuntimeState.running === true &&
    current.pid === expected.pid && current.birth === expected.birth &&
    current.powerGeneration === expected.powerGeneration && current.powerSequence === expected.powerSequence &&
    current.powerSerial === expected.powerSerial);
}
function applySteamRuntimeState(result) {
  steamRuntimeState = {
    running: result?.steamRunning === true ? true : result?.steamRunning === false ? false : null,
    steamPath: String(result?.steamPath || ''),
    steamClient: result?.steamRunning === true ? captureSteamClient(result) : null,
    checking: false
  };
  renderSteamRuntimeState();
}
function renderSteamRuntimeState() {
  const state = $('#steam-runtime-state');
  if (state) {
    const running = steamRuntimeState.running;
    state.className = `button steam-runtime-state ${running === true ? 'running' : running === false ? 'closed' : 'checking'}`;
    state.textContent = libraryText(running === true ? 'Steam 运行中' : running === false ? 'Steam 已关闭，可以导入' : 'Steam 检测中');
    state.title = libraryText(running === true ? '点击请求 Steam 温和退出' : running === false ? 'Steam 已关闭，可以导入；点击重新检测' : '正在检查 Steam 状态');
    state.disabled = running === null || (running === true && !captureSteamClient(steamRuntimeState));
  }
  const button = $('#commit-button');
  if (!button || activeTab === 'in-steam' || activeTab === 'native-steam') return;
  const running = steamRuntimeState.running;
  const label = '点击加入';
  button.innerHTML = libraryControls(`${librarySidebarState()?'加入 Steam':label} <span class="count-label">${formatSelectedCount(selectedPageCount())}</span>`);decorateLibrarySteamButton(button);
  // Closing Steam is an independent safety action; it must remain available
  // even when the current page has no selected game.
  button.disabled = running === null || (running !== true && selectedReadyCount() === 0);
  button.title = libraryText(running === true
    ? 'Steam 正在运行，点击后关闭 Steam；关闭后再点击加入 Steam'
    : running === false ? '加入当前页中已选中的项目（SteamID、封面和壁纸可为空）' : '正在检测 Steam 状态');
}
function refreshSteamRuntimeState(force = false) {
  if (!force && !steamRuntimeWatchAllowed()) return Promise.resolve(steamRuntimeState);
  const now = Date.now();
  if (!force && steamRuntimeRequest) return steamRuntimeRequest;
  if (!force && now - steamRuntimeLastCheck < 1800) return Promise.resolve(steamRuntimeState);
  if (steamRuntimeRequest) return steamRuntimeRequest;
  cancelSteamRuntimeWatchTimer();
  steamRuntimeState.checking = true;
  renderSteamRuntimeState();
  steamRuntimeRequest = invoke('steamCommitPreflight').then(result => {
    steamRuntimeLastCheck = Date.now();
    applySteamRuntimeState(result);
    return result;
  }).catch(() => {
    steamRuntimeLastCheck = Date.now();
    steamRuntimeState = { running: null, steamPath: '', steamClient: null, checking: false };
    renderSteamRuntimeState();
    return null;
  }).finally(() => { steamRuntimeRequest = null; syncSteamRuntimeWatch(); });
  return steamRuntimeRequest;
}
// One visible, focused library owns this timer. Background state changes can
// still update the UI, but must not restart a periodic system-process scan.
function steamRuntimeWatchAllowed() {
  const library = $('#library-view');
  return !steamRuntimeWatchClosed && !!library && !library.classList.contains('hidden') &&
    !document.hidden && document.hasFocus();
}
function cancelSteamRuntimeWatchTimer() {
  if (steamRuntimeWatchTimer) window.clearTimeout(steamRuntimeWatchTimer);
  steamRuntimeWatchTimer = 0;
}
function syncSteamRuntimeWatch(refresh = false) {
  const active = steamRuntimeWatchAllowed();
  const activated = active && !steamRuntimeWatchForeground;
  steamRuntimeWatchForeground = active;
  // The initial native open pipeline owns the first plan. A later foreground
  // edge rechecks membership through the existing coalesced refresh queue;
  // ordinary runtime timer ticks never enqueue a plan.
  if (active && typeof snapshot.dataRoot === 'string' && snapshot.dataRoot && snapshot.readOnly !== true) {
    if (activated && steamRuntimeWatchOpened) scheduleSilentRefresh({advisory:true,steamPlan:true});
    steamRuntimeWatchOpened = true;
  }
  if (!active) { cancelSteamRuntimeWatchTimer(); return; }
  if (steamRuntimeRequest) { cancelSteamRuntimeWatchTimer(); return; }
  if (refresh || activated) {
    cancelSteamRuntimeWatchTimer();
    void refreshSteamRuntimeState(true);
    return;
  }
  if (!steamRuntimeWatchTimer) steamRuntimeWatchTimer = window.setTimeout(() => {
    steamRuntimeWatchTimer = 0;
    if (steamRuntimeWatchAllowed()) void refreshSteamRuntimeState(true);
    else syncSteamRuntimeWatch();
  }, 3000);
}
function startSteamRuntimeWatch() {
  const resume = () => syncSteamRuntimeWatch();
  const pause = () => syncSteamRuntimeWatch();
  window.addEventListener('focus', resume);
  window.addEventListener('blur', pause);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pagehide', () => { steamRuntimeWatchClosed = true; pause(); });
  window.addEventListener('pageshow', () => { steamRuntimeWatchClosed = false; resume(); });
  syncSteamRuntimeWatch();
}
function renderSteamTarget() {
  // Do not show yesterday's negative cache as a live login warning. A fresh
  // result also survives older game-scan snapshots arriving out of order.
  const discovery = currentSteamAccountDiscovery();
  const checking = steamActionContextCurrent(steamAccountRequestOwner) || discovery === null;
  const accounts = steamAccounts();
  const status = checking ? '' : discovery.steamStatus;
  const copy = $('#steam-target-status');
  if (copy) copy.textContent = libraryText(checking ? '正在检测 Steam 账户'
    : accounts.length ? `已发现 ${accounts.length} 个 Steam 大屏用户，将自动同步全部用户`
    : status === 'installed-no-account' ? 'Steam 已安装，暂未检测到可用的账户目录'
    : status === 'not-installed' ? '未检测到 Steam，请先安装 Steam'
    : status === 'error' ? 'Steam 账户检测失败，可重新检测'
    : '正在检测 Steam 账户');
  const notice = $('#in-steam-limitation');
  if (!notice) return;
  if (status === 'not-installed') {
    notice.classList.remove('hidden');
    notice.innerHTML = libraryControls('未检测到 Steam。请先安装 Steam，再返回此窗口重新检测。<br><a href="https://store.steampowered.com/about/" target="_blank" rel="noreferrer">打开 Steam 官方下载页面</a>');
    const owner = steamAccountDiscoveryOwner;
    notice.querySelector('a')?.addEventListener('click', event => {
      event.preventDefault();
      if (steamActionContextCurrent(owner) && currentSteamAccountDiscovery()?.steamStatus === 'not-installed') {
        invoke('openSteamWebsite').catch(error => showError(error, libraryNotice));
      }
    });
    offerSteamWebsite(status);
  } else if (status === 'installed-no-account') {
    notice.classList.remove('hidden');
    notice.textContent = libraryText('暂未检测到可用的 Steam 账户目录。若已登录 Steam，请返回此窗口或重新打开游戏库以重新检测；这不代表 Steam 当前未登录。');
  } else if (status === 'error') {
    notice.classList.remove('hidden');
    notice.textContent = libraryText(discovery.error || 'Steam 账户检测失败，可重新检测。');
  } else {
    notice.classList.add('hidden');
    notice.textContent = '';
  }
  renderSteamRuntimeState();
  syncSteamRuntimeWatch();
}
function renderArtworkRefreshControl() {
  const button = $('#refresh-artwork-button');
  if (!button) return;
  const state = manualRefreshOwner && !steamActionContextCurrent(manualRefreshOwner) ? { phase: 'idle' } : manualRefreshProgress;
  let label = '手动刷新';
  if (state.phase === 'starting') label = '手动刷新（准备中）';
  else if (state.phase === 'queued') label = '手动刷新（排队中）';
  else if (state.phase === 'running') label = state.total > 0
    ? '手动刷新（' + (state.roundLabel || '第一轮') + ' ' + state.roundCurrent + '/' + state.roundTotal + '）'
    : '手动刷新（准备中）';
  else if (state.phase === 'completed') label = '手动刷新（已完成）';
  else if (state.phase === 'paused') label = '手动刷新（已暂停）';
  else if (state.phase === 'failed') label = '手动刷新（失败）';
  button.classList.toggle('paused', state.phase === 'queued' || state.phase === 'starting' || state.phase === 'paused');
  button.disabled = state.phase === 'starting' || state.phase === 'queued' || state.phase === 'running';
  button.setAttribute('aria-pressed', state.phase === 'running' ? 'true' : 'false');
  button.setAttribute('aria-label', libraryText(label));
  $('#refresh-artwork-label').textContent = libraryText(label);
}
function scrapeProgressText(state) {
  const roundLabel = state.roundLabel || (Number(state.round) === 2 ? '第二轮' : '第一轮');
  const current = Number.isFinite(Number(state.roundCurrent)) ? Number(state.roundCurrent) : 0;
  const total = Number.isFinite(Number(state.roundTotal)) ? Number(state.roundTotal) : 0;
  return total > 0 ? `后台刷新：${roundLabel} ${current}/${total}` : `后台刷新：${roundLabel} 准备中`;
}

function toggleGameSelection(game, pointerActivated = false) {
  const page = activeTab;
  const selectable = pageSelectable(game, page);
  if (!selectable) return;
  if (pointerActivated) currentCardDirectory = keyFor(game);
  const all = defaultPageKeys(page);
  const selected = pageSelectionKeys(page);
  const key = keyFor(game);
  if (selected.has(key)) selected.delete(key); else selected.add(key);
  storePageSelection(page, selected, all);
  renderLibrary();
  return true;
}

let workspaceSelectionAction = null;
function applyLibrarySelection(event, apply) {
  const target = event.currentTarget;
  if (!target?.closest('#library-view') || !workspaceInputTarget(target) ||
      activeWorkspaceModal() || workspaceDropdownCurrent(openWorkspaceDropdownState)) return;
  const action = workspaceSelectionAction?.selectionTarget === target ? workspaceSelectionAction : null;
  if (action) action.selectionTarget = null;
  // The render can replace a card. Capture the input's owner before applying the selection.
  const report = action ? workspaceFeedbackTarget(target) : workspaceTouchFeedback(event,target) && libraryRenderAllowed();
  if (!apply() || !report) return;
  if (action) action.selectionChanged = true;
  else libraryInteractionMessage('librarySelectionFeedback');
}
function selectLibraryGame(event, game, pointerActivated = false) {
  if (game) applyLibrarySelection(event, () => toggleGameSelection(game,pointerActivated));
}

function createCard(game) {
  const card = document.createElement("article"); card.className = "game-card"; card.tabIndex = 0; card.setAttribute("role", "button"); card.dataset.directory = keyFor(game);
  const unconfirmed = game.nativeScanUnconfirmed === true;
  if (unconfirmed) card.dataset.nativeScanUnconfirmed = 'true';
  card.dataset.executable = game.primaryExecutable || "";
  // Reuse the DOM for metadata-only changes, while event handlers always act
  // on the latest game record (especially its selected executable).
  card._setGame = next => {
    game = next;
    card.dataset.directory = keyFor(game);
    card.dataset.executable = game.primaryExecutable || '';
  };
  const name = gameDisplayName(game); const checked = isPageSelected(game); const canSelect = pageSelectable(game, activeTab);
  // Every waiting card is selectable. SteamID and artwork are optional and
  // can be completed later from the editor or background scraper.
  const steamIdPending = activeTab === 'not-in-steam' && !canSelect;
  card.classList.toggle("selection-enabled", canSelect); card.classList.toggle("selected-for-steam", checked); card.classList.toggle("unselected-for-steam", canSelect && !checked);
  card.classList.toggle("steam-id-pending", steamIdPending);
  card.classList.toggle("current-card", currentCardDirectory === keyFor(game));
  card.setAttribute("aria-pressed", canSelect ? (checked ? "true" : "false") : "false");
  card.setAttribute("aria-disabled", steamIdPending ? "true" : "false");
  card.setAttribute("aria-label", libraryText(`${name}，${canSelect ? (checked ? "已选中，点击或按 A 取消选择；按 X 编辑" : "未选中，点击或按 A 选择；按 X 编辑") : steamIdPending ? "Steam AppID 尚未正式验证，不能加入；双击或按 X 编辑" : "按 X 编辑"}`));
  card.title = libraryText(steamIdPending ? "Steam AppID 尚未正式验证，不能加入；双击或按 X 编辑" : "双击编辑");
  card.innerHTML = `<span class="card-art-glow" aria-hidden="true"></span><div class="game-main"><div class="cover-placeholder">${artworkMarkup(game, name)}</div><div><h2 class="game-card-name">${escapeHtml(name)}</h2></div></div><span class="game-card-scrape-overlay" aria-hidden="true"><span class="spinner"></span><span class="game-card-scrape-label">${libraryText('正在刮削')}</span></span>`;
  if (unconfirmed) {
    card.setAttribute('aria-disabled', 'true');
    card.setAttribute('aria-label', libraryText(`${name}，Steam 安装状态待确认`));
    card.title = libraryText('Steam 安装状态待确认');
    card.querySelector('.cover-placeholder').insertAdjacentHTML('beforeend', '<span class="native-scan-unconfirmed">待确认</span>');
  }
  // Keep the glow on the exact same priority/deletion path as the visible
  // card image. The old shortcut bypassed artworkEntry(), so an explicitly
  // deleted manual cover still left the stale automatic image as a glow.
  const cardArtwork = artworkEntry(game, 'cover');
  const cardArtworkUrl = artworkPreviewUrl(cardArtwork);
  const glow = card.querySelector(".card-art-glow");
  if (glow && cardArtworkUrl) glow.style.backgroundImage = `url("${cardArtworkUrl.replaceAll('"', '%22')}")`;
  // Replace only the failed picture. The cover also owns the selection mark
  // and controller edit hint, which must remain usable without artwork.
  const image = card.querySelector("img"); if (image) image.addEventListener("error", () => { image.replaceWith(document.createTextNode(initials(name))); }, { once: true });
  card.addEventListener("focus", () => {
    currentCardDirectory = keyFor(game);
    libraryCards().forEach(item => item.classList.remove("current-card"));
    card.classList.add("current-card");
  });
  card.addEventListener("blur", () => {
    if (currentCardDirectory === keyFor(game) && !card.matches(":hover")) {
      currentCardDirectory = '';
      card.classList.remove("current-card");
    }
  });
  card.addEventListener("pointerenter", () => {
    currentCardDirectory = keyFor(game);
    libraryCards().forEach(item => item.classList.remove("current-card"));
    card.classList.add("current-card");
  });
  card.addEventListener("pointerdown", event => {
    if (event.isPrimary === false) return;
    currentCardDirectory = keyFor(game);
    libraryCards().forEach(item => item.classList.remove("current-card"));
    card.classList.add("current-card");
    // WebView does not consistently focus an article with tabindex on click.
    // Preserve the clicked card as the controller origin instead of leaving
    // focus on body, where the next ArrowUp used to scroll the document.
    focusWorkspaceElement(card, false);
  });
  card.addEventListener("pointerleave", () => {
    if (currentCardDirectory === keyFor(game) && document.activeElement !== card) {
      currentCardDirectory = '';
      card.classList.remove("current-card");
    }
  });
  if (unconfirmed) return card;
  card.addEventListener("click", event => { if (event.target.closest("button,input,select")) return; if (canSelect) selectLibraryGame(event, game, event.isTrusted && card.matches(":hover")); else if (!steamIdPending) openEdit(game); });
  card.addEventListener("dblclick", event => { if (event.target === card || event.target.closest(".game-main")) openEdit(game); });
  card.addEventListener("keydown", event => {
    if (event.target !== card) return;
    if (event.key.toLowerCase() === "x") {
      event.preventDefault();
      event.stopPropagation();
      openEdit(game);
    } else if (event.key === "Enter" || event.key === " ") {
      // The card owns activation. Stop bubbling so the window-level
      // navigation handler cannot click the same card a second time.
      event.preventDefault();
      event.stopPropagation();
      if (canSelect) selectLibraryGame(event, game); else if (!steamIdPending) openEdit(game);
    }
  });
  applyScrapeCardState(card, game);
  return card;
}
function libraryCards() { return [...library.querySelectorAll('.game-card')]; }
function navigableLibraryCards() {
  return libraryCards().filter(item => !item.classList.contains('hidden') &&
    item.getClientRects().length > 0 && getComputedStyle(item).visibility !== 'hidden');
}
function focusLibraryCard(card = navigableLibraryCards()[0]) { return focusWorkspaceElement(card); }
function moveCardFocus(card, key) {
  const rows = [];
  const visibleCards = navigableLibraryCards();
  if (!visibleCards.length) return false;
  const rowTolerance = Math.max(10, Math.min(40, (visibleCards[0].getBoundingClientRect().height || 0) * 0.2));
  for (const item of visibleCards) {
    const rect = item.getBoundingClientRect();
    let row = rows.find(candidate => Math.abs(candidate.top - rect.top) <= rowTolerance);
    if (!row) { row = { top: rect.top, items: [] }; rows.push(row); }
    row.items.push({ item, left: rect.left });
  }
  rows.sort((a, b) => a.top - b.top);
  rows.forEach(row => row.items.sort((a, b) => a.left - b.left));
  const rowIndex = rows.findIndex(row => row.items.some(entry => entry.item === card));
  if (rowIndex < 0) return false;
  const currentRow = rows[rowIndex];
  const currentIndex = currentRow.items.findIndex(entry => entry.item === card);
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const nextIndex = currentIndex + (key === 'ArrowLeft' ? -1 : 1);
    if (nextIndex < 0 || nextIndex >= currentRow.items.length) return true;
    return focusLibraryCard(currentRow.items[nextIndex].item);
  }
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return false;
  const nextRowIndex = rowIndex + (key === 'ArrowUp' ? -1 : 1);
  if (nextRowIndex < 0) return false;
  if (nextRowIndex >= rows.length) return true;
  const currentLeft = currentRow.items[currentIndex].left;
  const target = rows[nextRowIndex].items.reduce((best, entry) => {
    if (!best) return entry;
    return Math.abs(entry.left - currentLeft) < Math.abs(best.left - currentLeft) ? entry : best;
  }, null);
  return target ? focusLibraryCard(target.item) : true;
}
function activeLibraryCard() { const active = document.activeElement; return active?.classList?.contains('game-card') ? active : null; }
function isVisuallyPresent(item) {
  if (!item || item.disabled || item.closest('.hidden')) return false;
  const style = getComputedStyle(item);
  return style.visibility !== 'hidden' && item.getClientRects().length > 0;
}
function libraryPageTabs() { return [...document.querySelectorAll('#library-view:not(.hidden) .page-tab:not(.hidden):not(:disabled)')].filter(isVisuallyPresent); }
function libraryToolbarItems() { return [...document.querySelectorAll('#library-view:not(.hidden) #directory-settings-toggle, #library-view:not(.hidden) #manual-game-settings-toggle, #library-view:not(.hidden) .steam-bar .button:not(.hidden):not(:disabled)')].filter(isVisuallyPresent); }
function libraryPopupItems() { return [...document.querySelectorAll('#library-view:not(.hidden) .menu-popover-panel:not(.hidden) button:not(:disabled), #library-view:not(.hidden) .menu-popover-panel:not(.hidden) [tabindex]:not([tabindex="-1"])')].filter(isVisuallyPresent); }
function libraryHeaderItems() { return [...document.querySelectorAll('#library-view:not(.hidden) #steam-runtime-state, #library-view:not(.hidden) #back-entry-button')].filter(isVisuallyPresent); }
function libraryFocusItems() { if(librarySidebarState())return visibleFocusables($('#library-view'));return [...libraryHeaderItems(), ...libraryPageTabs(), ...libraryToolbarItems(), ...libraryPopupItems(), ...libraryCards().filter(item => !item.classList.contains('hidden'))]; }
function focusLibraryItem(item) { return focusWorkspaceElement(item); }
function moveFocusWithinRow(items, active, key) {
  if (!items.length) return false;
  let index = items.indexOf(active);
  if (index < 0) index = key === 'ArrowLeft' || key === 'ArrowUp' ? items.length - 1 : 0;
  const nextIndex = index + (key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1);
  if (nextIndex < 0 || nextIndex >= items.length) return true;
  return focusLibraryItem(items[nextIndex]);
}
function libraryFocusZone() {
  const active = document.activeElement;
  const popup = active?.closest?.('.menu-popover-panel:not(.hidden)');
  if (popup) return { name: 'popup', item: active, popup };
  if (active?.classList?.contains('game-card')) return { name: 'cards', item: active };
  if (libraryPageTabs().includes(active)) return { name: 'tabs', item: active };
  if (libraryToolbarItems().includes(active)) return { name: 'toolbar', item: active };
  if (libraryHeaderItems().includes(active)) return { name: 'header', item: active };
  return { name: 'none', item: active };
}
function moveLibraryDirectional(key) {
  if(librarySidebarState())return librarySidebarMove(key);
  const activeCard = activeLibraryCard();
  if (activeCard) {
    currentCardDirectory = activeCard.dataset.directory.toLocaleLowerCase();
    libraryCards().forEach(item => item.classList.toggle("current-card", item === activeCard));
  }
  const zone = libraryFocusZone();
  const tabs = libraryPageTabs();
  const toolbar = libraryToolbarItems();
  const popup = libraryPopupItems();
  const header = libraryHeaderItems();
  const cards = navigableLibraryCards();
  const allItems = visibleFocusables($('#library-view')).filter(item =>
    !item.matches('.workspace-native-select') && !item.closest('.workspace-dropdown-menu'));
  if (zone.name === 'popup') {
    if (key === 'ArrowUp') {
      const trigger = zone.item.closest('.menu-popover')?.querySelector('.menu-toggle');
      return focusWorkspaceElement(trigger) || true;
    }
    return moveSpatialFocus(popup, key, zone.item) || true;
  }
  if (zone.name === 'toolbar' && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    // Keep horizontal movement on the actual toolbar row. A page-wide
    // nearest-neighbour search can jump from the refresh button into a card
    // when the toolbar wraps at 720p.
    return moveSpatialFocus(toolbar, key, zone.item) || true;
  }
  if (zone.name === 'toolbar' && key === 'ArrowDown' &&
      zone.item.matches('#directory-settings-toggle, #manual-game-settings-toggle')) {
    const panel = zone.item.closest('.menu-popover')?.querySelector('.menu-popover-panel:not(.hidden)');
    if (panel) return focusWorkspaceElement(libraryPopupItems()[0]) || true;
  }
  // The old zone-specific fallback treated the card grid as a separate
  // linear list. At the first row that left ArrowUp to the browser, and the
  // editor had the same problem in reverse. Use the actual screen geometry
  // for every visible library control so cards, tabs, toolbar and headers form
  // one reachable spatial graph.
  if (zone.name === 'cards' && key === 'ArrowUp' && zone.item) {
    const cardRect = zone.item.getBoundingClientRect();
    const hasCardAbove = cards.some(card => card !== zone.item &&
      card.getBoundingClientRect().top < cardRect.top - Math.max(12, cardRect.height * .2));
    if (!hasCardAbove) {
      const targetToolbar = toolbar.slice().sort((left, right) => {
        const lx = left.getBoundingClientRect().left + left.getBoundingClientRect().width / 2;
        const rx = right.getBoundingClientRect().left + right.getBoundingClientRect().width / 2;
        const cx = cardRect.left + cardRect.width / 2;
        return Math.abs(lx - cx) - Math.abs(rx - cx);
      })[0];
      if (focusWorkspaceElement(targetToolbar)) return true;
    }
  }
  if (zone.name === 'none') {
    const fallback = (key === 'ArrowUp' || key === 'ArrowLeft')
      ? (tabs[0] || header[0] || toolbar[0] || cards[0])
      : (toolbar[0] || tabs[0] || cards[0] || header[0]);
    return focusWorkspaceElement(fallback) || true;
  }
  const moved = moveSpatialFocus(allItems, key, zone.item);
  if (moved) return true;
  if (zone.name === 'cards' && key === 'ArrowUp') {
    return focusWorkspaceElement(toolbar[0] || tabs.find(tab => tab.dataset.tab === activeTab) || header[0]) || true;
  }
  if (!zone.item) {
    return focusWorkspaceElement((key === 'ArrowUp' || key === 'ArrowLeft')
      ? (tabs[0] || header[0]) : (toolbar[0] || cards[0])) || true;
  }
  return true;
}
function libraryFocusFallback() {
  const page=librarySidebarState()?.page;
  const preferred=page==='sources'?$('#pick-root-button'):page==='manual'?$('#pick-game-button'):navigableLibraryCards()[0]||$('#library-search')||libraryPageTabs()[0]||libraryToolbarItems()[0];
  return isVisuallyPresent(preferred)?preferred:libraryFocusItems().find(isVisuallyPresent)||null;
}
function ensureLibraryFocus() {
  if (!libraryRenderAllowed() || $('#library-view').classList.contains('hidden') || libraryModalOpen()) return true;
  if (libraryFocusZone().name !== 'none' || libraryFocusItems().includes(document.activeElement)) return true;
  const target = resolveLibraryFocusDescriptor(libraryFocusMemory) || libraryFocusFallback();
  return target ? focusWorkspaceElement(target, false) : false;
}
function scheduleLibraryFocusRepair() {
  const delays = [0, 32, 96, 220, 480];
  let attempt = 0;
  const repair = () => {
    if (ensureLibraryFocus() || attempt >= delays.length - 1) return;
    attempt += 1;
    window.setTimeout(repair, delays[attempt]);
  };
  window.requestAnimationFrame(repair);
}
function visibleFocusables(root) {
  if (!root) return [];
  return [...root.querySelectorAll('button,input,select,summary,[tabindex]')].filter(item => {
    if (item.disabled || item.getAttribute('aria-hidden') === 'true' || item.closest('.hidden')) return false;
    const style = getComputedStyle(item);
    return style.visibility !== 'hidden' && item.getClientRects().length > 0;
  });
}
function focusWorkspaceElement(item, scroll = true) {
  if (!item) return false;
  // A semantic controller event is not a browser key event, but physical
  // keyboard arrows still are. Focus first without allowing the browser to
  // perform its own document scroll, then reveal only the chosen target.
  item.focus({ preventScroll: true });
  if (scroll) item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
function focusModalItem(root, preferred = null) {
  const items = visibleFocusables(root);
  const item = preferred && items.includes(preferred) ? preferred : items[0];
  return focusWorkspaceElement(item);
}
function spatialNavigationTarget(items, active, key) {
  if (!Array.isArray(items) || !items.length) return null;
  const current = active && items.includes(active) ? active : null;
  if (!current) {
    return (key === 'ArrowUp' || key === 'ArrowLeft') ? items[items.length - 1] : items[0];
  }
  const source = current.getBoundingClientRect();
  const sourceX = source.left + source.width / 2;
  const sourceY = source.top + source.height / 2;
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const positive = key === 'ArrowRight' || key === 'ArrowDown';
  const candidates = items.filter(item => {
    if (item === current) return false;
    const rect = item.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (horizontal) return positive ? x > sourceX + 1 : x < sourceX - 1;
    return positive ? y > sourceY + 1 : y < sourceY - 1;
  });
  if (!candidates.length) return null;
  const sourceRight = source.right;
  const sourceBottom = source.bottom;
  const scored = candidates.map(item => {
    const rect = item.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const primary = horizontal
      ? (positive ? Math.max(0, rect.left - sourceRight) : Math.max(0, source.left - rect.right))
      : (positive ? Math.max(0, rect.top - sourceBottom) : Math.max(0, source.top - rect.bottom));
    const orthogonal = horizontal ? Math.abs(y - sourceY) : Math.abs(x - sourceX);
    const sourceSpan = horizontal ? source.height : source.width;
    const targetSpan = horizontal ? rect.height : rect.width;
    const overlap = horizontal
      ? Math.max(0, Math.min(source.bottom, rect.bottom) - Math.max(source.top, rect.top))
      : Math.max(0, Math.min(source.right, rect.right) - Math.max(source.left, rect.left));
    const overlapRatio = overlap / Math.max(1, Math.min(sourceSpan, targetSpan));
    // Prefer elements in the same visual row/column. A small overlap bonus
    // keeps a wide toolbar or a full-width action bar from stealing focus
    // from the card directly above/below it.
    const score = primary + orthogonal * (overlapRatio > 0 ? 1.8 : 4.2) - overlapRatio * 140;
    return { item, score, primary, orthogonal };
  });
  scored.sort((left, right) => left.score - right.score || left.primary - right.primary || left.orthogonal - right.orthogonal);
  return scored[0]?.item || null;
}
function moveSpatialFocus(items, key, active = document.activeElement) {
  const target = spatialNavigationTarget(items, active, key);
  if (!target) return false;
  return focusWorkspaceElement(target);
}
function moveContainerFocus(root, key) {
  return moveSpatialFocus(visibleFocusables(root), key);
}
function editIdentityFocusTarget(key, active) {
  const nameTargets = [$('#identity-name'), workspaceDropdownTriggerForSelect($('#identity-name-candidates'))]
    .filter(item => item && isVisuallyPresent(item));
  const idTargets = [$('#identity-steam-id'), $('#identity-steam-id-clear')]
    .filter(item => item && isVisuallyPresent(item));
  const wallpaper = $('#artwork-wallpaper-preview');
  if (key === 'ArrowUp' && idTargets.includes(active)) return nameTargets[0] || null;
  if (key === 'ArrowUp' && nameTargets.includes(active)) return wallpaper || null;
  if (key === 'ArrowDown' && nameTargets.includes(active)) return idTargets[0] || null;
  return null;
}
function editArtworkFocusTarget(key, active, focusItems) {
  const cover = $('#artwork-cover-preview');
  const long = $('#artwork-long-preview');
  const wallpaper = $('#artwork-wallpaper-preview');
  const repair = $('#edit-repair-steam-artwork');
  if (active === long && key === 'ArrowDown' && focusItems.includes(repair)) return repair;
  if (active === repair && key === 'ArrowUp' && focusItems.includes(long)) return long;
  const detailsTarget = () => ['#edit-primary-select', '#edit-bucket-select']
    .map(selector => workspaceDropdownTriggerForSelect($(selector)))
    .find(trigger => focusItems.includes(trigger)) || null;
  const retry = $('#shared-wallpaper-download-status button');
  if (active === retry && retry) {
    if (key === 'ArrowUp' && focusItems.includes(wallpaper)) return wallpaper;
    if (key === 'ArrowDown') return detailsTarget();
  }
  const modes = visibleFocusables($('#edit-modal .shared-wallpaper-settings')).filter(item => !item.matches('.workspace-native-select'));
  if (modes.includes(active)) {
    if (key === 'ArrowUp') return focusItems.includes(wallpaper) ? wallpaper : active;
    if (key === 'ArrowDown') return focusItems.includes(retry) ? retry : detailsTarget();
    if (key === 'ArrowLeft' || key === 'ArrowRight') return spatialNavigationTarget(modes, active, key) || active;
  }
  if (!cover || !long || !wallpaper || ![cover, long, wallpaper].includes(active)) return null;
  if (key === 'ArrowUp') {
    if (active === long) return focusItems.includes(cover) ? cover : null;
    return active;
  }
  if (key === 'ArrowDown') {
    if (active === cover && focusItems.includes(long)) return long;
    if (active === wallpaper && modes.length)
      return modes.find(item => item.dataset.sharedWallpaperMode === sharedWallpaperMode()) || modes[0];
    if (active === wallpaper && focusItems.includes(retry)) return retry;
    return detailsTarget();
  }
  if (key === 'ArrowRight' && (active === cover || active === long)) return focusItems.includes(wallpaper) ? wallpaper : null;
  if (key === 'ArrowLeft' && active === wallpaper) return focusItems.includes(cover) ? cover : null;
  return active;
}
function editModalFocusItems() {
  const modal = $('#edit-modal');
  return visibleFocusables(modal).filter(item => !item.matches('.workspace-native-select'));
}
function editModalRowFor(item) {
  return item?.closest?.('[data-edit-row]')?.dataset.editRow || '';
}
function editModalRows(items) {
  const rows = [];
  for (const item of items) {
    const row = editModalRowFor(item);
    if (row && !rows.includes(row)) rows.push(row);
  }
  return rows;
}
function moveEditModalFocus(key) {
  const items = editModalFocusItems();
  if (!items.length) return false;
  const active = document.activeElement;
  if (['ArrowLeft', 'ArrowRight'].includes(key) && active?.closest('.edit-actions')) {
    const bounds = active.getBoundingClientRect();
    const row = items.filter(item => {
      if (!item.closest('.edit-actions')) return false;
      const rect = item.getBoundingClientRect();
      return Math.min(bounds.bottom, rect.bottom) - Math.max(bounds.top, rect.top) > .5;
    });
    return moveSpatialFocus(row, key) || true;
  }
  const artworkTarget = editArtworkFocusTarget(key, active, items);
  if (artworkTarget) return focusWorkspaceElement(artworkTarget);
  const identityTarget = editIdentityFocusTarget(key, document.activeElement);
  if (identityTarget) return focusWorkspaceElement(identityTarget);
  // Do not use data-edit-row here. Those values describe semantic form
  // groups, not the visual layout: cover and wallpaper are side by side, and
  // the primary/name controls can be in different columns. The controller
  // must follow the rendered rectangles exactly.
  return moveSpatialFocus(items, key) || true;
}
function activeWorkspaceModal() {
  const modalOrder = [...document.querySelectorAll('.modal')];
  return modalOrder.filter(item => !item.classList.contains('hidden')).sort((left, right) => {
    const leftZ = Number.parseInt(getComputedStyle(left).zIndex, 10) || 0;
    const rightZ = Number.parseInt(getComputedStyle(right).zIndex, 10) || 0;
    if (leftZ !== rightZ) return rightZ - leftZ;
    return modalOrder.indexOf(right) - modalOrder.indexOf(left);
  })[0] || null;
}
function artworkActionControls() {
  const modal = $('#artwork-action-modal');
  if (!modal || modal.classList.contains('hidden')) return [];
  return ['#artwork-action-search', '#artwork-action-replace', '#artwork-action-delete']
    .map(selector => $(selector))
    .filter(item => item && !item.disabled && item.offsetParent !== null);
}
function focusArtworkActionControl(index = 0) {
  const controls = artworkActionControls();
  if (!controls.length) return false;
  const target = controls[Math.max(0, Math.min(controls.length - 1, index))];
  return focusWorkspaceElement(target);
}
function handleArtworkActionGamepadKey(event) {
  const modal = $('#artwork-action-modal');
  if (!modal || modal.classList.contains('hidden')) return false;
  const controls = artworkActionControls();
  if (!controls.length) return true;
  const active = document.activeElement;
  if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault(); event.stopPropagation();
    const current = controls.indexOf(active);
    const index = Math.max(0, Math.min(controls.length - 1, current < 0 ? 0 : current + (event.key === 'ArrowRight' ? 1 : -1)));
    return focusArtworkActionControl(index);
  }
  if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault(); event.stopPropagation();
    return true;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault(); event.stopPropagation();
    if (controls.includes(active)) { active.click(); return true; }
    focusArtworkActionControl(0);
    return true;
  }
  return false;
}
function identitySearchModalControls() {
  const modal = $('#identity-search-modal');
  if (!modal || modal.classList.contains('hidden')) return [];
  const trigger = workspaceDropdownTriggerForSelect($('#identity-search-select'));
  const confirm = $('#identity-search-confirm');
  return [trigger, confirm].filter(item => item && isVisuallyPresent(item));
}
function handleIdentitySearchGamepadKey(event) {
  const modal = $('#identity-search-modal');
  if (!modal || modal.classList.contains('hidden')) return false;
  const controls = identitySearchModalControls();
  if (!controls.length) return true;
  const active = document.activeElement;
  if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    const current = controls.indexOf(active);
    const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
    if (current >= 0 && next >= 0 && next < controls.length) focusWorkspaceElement(controls[next]);
    return true;
  }
  if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    // This modal is a single visual column. Do not let horizontal movement
    // jump from the candidate control to the close button in the header.
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  return false;
}
function handleModalGamepadKey(event) {
  const modal = activeWorkspaceModal();
  if (!modal) return false;
  const key = event.key;
  const active = document.activeElement;
  // DOM focus can still belong to the covered editor or library.
  if ((key === 'Enter' || key === ' ') && (!modal.contains(active) || !workspaceInputTarget(active))) {
    event.preventDefault(); event.stopPropagation();
    return true;
  }
  if (modal.id === 'artwork-action-modal' && handleArtworkActionGamepadKey(event)) return true;
  if (modal.id === 'identity-search-modal' && handleIdentitySearchGamepadKey(event)) return true;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key)) {
    event.preventDefault(); event.stopPropagation();
    if (active?.classList?.contains('artwork-candidate') && moveArtworkCandidateFocus(active, key)) return true;
    if (modal.id === 'edit-modal') return moveEditModalFocus(key);
    return moveContainerFocus(modal, key);
  }
  if (key === 'Enter' || key === ' ') {
    if(event.workspaceAction&&modal.id==='identity-search-modal'&&active.id==='identity-search-confirm'){
      event.preventDefault();event.stopPropagation();
      const feedback=event.acceptFeedback&&workspaceFeedbackTarget(active);
      const picked=selectIdentitySearchCandidate(active,feedback);
      event.workspaceDeferredFeedback=typeof picked?.then==='function';
      event.selectionChanged=picked===true&&feedback;
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-modal'&&active.id==='identity-steam-id-clear'){
      event.preventDefault();event.stopPropagation();
      const feedback=event.acceptFeedback&&workspaceFeedbackTarget(active);
      event.selectionChanged=clearIdentityDraftSteamId(active)&&feedback;
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-modal'&&active.id==='edit-launch-reset'){
      event.preventDefault();event.stopPropagation();
      const feedback=event.acceptFeedback&&workspaceFeedbackTarget(active);
      event.selectionChanged=resetEditLaunchSource(active)&&feedback;
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-modal'&&active.id==='edit-launch-pick'){
      event.preventDefault();event.stopPropagation();
      void pickEditLaunchSource(active,event.acceptFeedback&&workspaceFeedbackTarget(active));
      return true;
    }
    if (event.workspaceAction && modal.id === 'steam-commit-modal' && active?.id === 'steam-commit-confirm') {
      event.preventDefault(); event.stopPropagation();
      void confirmBatchSteamCommit(event.acceptFeedback && workspaceFeedbackTarget(active));
      return true;
    }
    if(event.workspaceAction&&modal.id==='steam-delete-modal'&&active?.id==='steam-delete-confirm'){
      event.preventDefault();event.stopPropagation();
      if(workspaceInputTarget(active))void confirmBatchSteamRemoval(event.acceptFeedback&&workspaceFeedbackTarget(active));
      return true;
    }
    if(event.workspaceAction&&modal.id==='confirm-modal'&&active?.matches('#confirm-confirm,#confirm-alternative')&&confirmReturnFocus?.onUserAccept){
      event.preventDefault();event.stopPropagation();
      if(workspaceInputTarget(active))closeConfirm(active.id==='confirm-confirm'?true:'alternative',event.acceptFeedback);
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-launch-modal'&&active?.id==='edit-launch-main'&&editLaunchMenu?.fileState==='missing'){
      event.preventDefault();event.stopPropagation();
      void performEditLaunchFile('createLaunchFile',workspaceFeedbackTarget(active));
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-modal'&&active?.id==='edit-save-content'){
      event.preventDefault();event.stopPropagation();
      void saveEditorContent(workspaceFeedbackTarget(active));
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-modal'&&active?.id==='edit-add-to-steam'){
      event.preventDefault();event.stopPropagation();
      void joinEditedGameToSteam(workspaceFeedbackTarget(active));
      return true;
    }
    if(event.workspaceAction&&modal.id==='edit-modal'&&active?.id==='edit-repair-steam-artwork'){
      event.preventDefault();event.stopPropagation();
      void requestEditorSteamArtworkRepair(false,event.acceptFeedback&&workspaceFeedbackTarget(active));
      return true;
    }
    if (event.workspaceAction && modal.id === 'edit-modal' && active?.matches('[data-shared-wallpaper-mode]')) {
      event.preventDefault(); event.stopPropagation();
      void selectSharedWallpaperMode(active, event.acceptFeedback && workspaceFeedbackTarget(active));
      return true;
    }
    if (modal.id === 'edit-modal' && active?.matches?.('.artwork-dropzone[data-artwork-editable="true"]')) {
      event.preventDefault(); event.stopPropagation(); return openArtworkActionMenu(active.dataset.artworkType);
    }
    if (active?.matches?.('button,summary')) { event.preventDefault(); event.stopPropagation(); active.click(); return true; }
    // A semantic action on a text field is consumed by the editor boundary;
    // it must never fall through to the library card or activate the form
    // twice. Physical keyboard typing remains untouched by routeWorkspaceKey.
    if (event.workspaceAction && isFormInputTarget(active)) {
      requestGamepadKeyboard(active);
      return true;
    }
    return false;
  }
  return false;
}
function isFormInputTarget(target = document.activeElement) {
  const element = target instanceof Element ? target : document.activeElement;
  return Boolean(element?.matches?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}
// Controller navigation selects text fields without making them editable.
// Unlock only on A/Enter or a pointer gesture; blur/B restores navigation mode.
function configureControllerTextInput(target, editable = true) {
  if (!target?.matches?.('[data-controller-input]')) return;
  target.dataset.controllerEditable = String(editable);
  finishControllerTextInput(target);
}
function finishControllerTextInput(target) {
  if (!target?.matches?.('[data-controller-input]')) return false;
  const wasEditing = target.dataset.controllerEditing === 'true';
  delete target.dataset.controllerEditing;
  target.readOnly = true;
  return wasEditing;
}
function beginControllerTextInput(target) {
  if (!target?.matches?.('[data-controller-input]') || target.disabled ||
      target.dataset.controllerEditable === 'false') return false;
  target.dataset.controllerEditing = 'true';
  target.readOnly = false;
  target.focus({ preventScroll: false });
  return true;
}
document.querySelectorAll('[data-controller-input]').forEach(target => {
  configureControllerTextInput(target);
  target.addEventListener('pointerdown', event => {
    if (event.button === 0) beginControllerTextInput(target);
  });
  target.addEventListener('blur', () => finishControllerTextInput(target));
});
function requestGamepadKeyboard(target = document.activeElement) {
  if (target?.matches?.('[data-controller-input]') && !beginControllerTextInput(target)) return false;
  if (!isFormInputTarget(target) || target.disabled || target.readOnly ||
      !target.matches?.('input:not([readonly]), textarea:not([readonly]), [contenteditable="true"], [contenteditable=""]')) return false;
  target.focus({ preventScroll: false });
  invoke('keyboard').catch(() => {});
  return true;
}
function handleEntryGamepadKey(event) {
  if ($('#entry-view').classList.contains('hidden') || activeWorkspaceModal()) return false;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) {
    event.preventDefault(); event.stopPropagation(); return moveContainerFocus($('#entry-view'), event.key);
  }
  if (event.key === 'Enter' || event.key === ' ') {
    const active = document.activeElement;
    if (active?.matches?.('button,summary')) { event.preventDefault(); event.stopPropagation(); active.click(); return true; }
    const defaultAction = $('#open-library-button');
    if (defaultAction) { event.preventDefault(); event.stopPropagation(); defaultAction.focus(); defaultAction.click(); return true; }
  }
  return false;
}
function libraryModalOpen() { return Boolean(activeWorkspaceModal()); }
function handleLibraryGamepadKey(event) {
  if(librarySidebarState()&&!libraryModalOpen()&&event.key==='Enter'&&document.activeElement?.id==='library-search'){event.preventDefault();requestGamepadKeyboard(document.activeElement);return true;}
  if ($('#library-view').classList.contains('hidden') || libraryModalOpen()) return false;
  const cards = libraryCards(); if (!cards.length && !libraryFocusItems().length) return false;
  const key = event.key;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key)) {
    event.preventDefault(); event.stopPropagation();
    return moveLibraryDirectional(key);
  }
  if (key === 'Enter' || key === ' ') {
    event.preventDefault(); event.stopPropagation();
    const active = document.activeElement;
    if (event.workspaceAction && active?.id === 'scan-library-button') {
      void startManualLibraryScan(active, event.acceptFeedback && workspaceFeedbackTarget(active));
      return true;
    }
    if (event.workspaceAction && active?.id === 'refresh-artwork-button') {
      event.workspaceDeferredFeedback = true;
      void startNonBlockingRefresh(active, event.acceptFeedback && workspaceFeedbackTarget(active));
      return true;
    }
    if (event.workspaceAction && active?.id === 'steam-runtime-state') {
      event.workspaceDeferredFeedback = true;
      void activateSteamRuntimeState(active, event.acceptFeedback && workspaceFeedbackTarget(active));
      return true;
    }
    if (event.workspaceAction && active?.matches('#pick-root-button,#pick-game-button')) {
      void startLibraryPathPicker(active, event.acceptFeedback && workspaceFeedbackTarget(active));
      return true;
    }
    if (event.workspaceAction && active?.id==='update-steam-artwork-button') {
      void requestBatchSteamArtworkRepair(event.acceptFeedback&&workspaceFeedbackTarget(active));
      return true;
    }
    if (event.acceptFeedback && active?.matches('.game-card.selection-enabled,#library-dock-select,#page-select-all,#page-invert-selection,button[data-library-density]')) {
      event.selectionTarget = active;
      const prior = workspaceSelectionAction;
      workspaceSelectionAction = event;
      try { active.click(); } finally { workspaceSelectionAction = prior; }
      return true;
    }
    if (active?.matches?.('button,.game-card,summary')) { active.click(); return true; }
    return focusLibraryCard(cards[0]);
  }
  if (key.toLowerCase() === 'x') {
    event.preventDefault(); event.stopPropagation();
    const card = activeLibraryCard() || cards[0];
    if (!activeLibraryCard()) return focusLibraryCard(card);
    const game = mergedGames().find(item => keyFor(item) === card.dataset.directory);
    if (game) openEdit(game);
    return true;
  }
  return false;
}
function cycleLibraryTab(direction) {
  const tabs = [...document.querySelectorAll('.page-tab')]; if (!tabs.length) return;
  let index = tabs.findIndex(item => item.dataset.tab === activeTab); if (index < 0) index = 0;
  index = (index + direction + tabs.length) % tabs.length;
  activeTab = tabs[index].dataset.tab; renderLibrary(); focusLibraryCard(libraryCards()[0]);
}
function pageSelectableGames() { return mergedGames().filter(game => pageSelectable(game, activeTab) && librarySidebarMatches(game)); }
function setPageSelection(mode) {
  const games = pageSelectableGames(), keys = games.map(keyFor);
  if (!keys.length) return false;
  let changed;
  if (mode === 'all') {
    changed = games.some(game => !isPageSelected(game));
    if (activeTab === 'not-in-steam') selectedGameDirectories = null;
    else if (activeTab === 'in-steam') selectedSteamDirectories = null;
    else selectedCategoryDirectories[activeTab] = new Set(keys);
  } else {
    const current = pageSelectionKeys(activeTab), next = new Set(keys.filter(key => !current.has(key)));
    changed = games.some((game,index) => isPageSelected(game) !== next.has(keys[index]));
    storePageSelection(activeTab,next,keys);
  }
  renderLibrary();
  return changed;
}
function syncPageSelectionControls() {
  const selectable = ['not-in-steam', 'in-steam', 'unclassified', 'non-game'].includes(activeTab);
  const enabled = selectable && pageSelectableGames().length > 0;
  const allBtn = $('#page-select-all');
  const invertBtn = $('#page-invert-selection');
  if (allBtn) { allBtn.classList.toggle('hidden', !selectable); allBtn.disabled = !enabled; }
  if (invertBtn) { invertBtn.classList.toggle('hidden', !selectable); invertBtn.disabled = !enabled; }
}
// Use visible cards as anchors: inserting/removing games above the viewport
// should keep the same game at the same screen position, not just the same Y.
function libraryCardViewportTop(card) {
  // Selection scales a card visually; anchor its layout position so toggling
  // that animation cannot move the page by a few pixels on every click.
  let top = 0;
  for (let item = card; item; item = item.offsetParent) top += item.offsetTop;
  return top - window.scrollY;
}
function captureLibraryViewport() {
  if (library._renderedTab !== activeTab) return null;
  const scroll=$('#library-sidebar-scroll');if(scroll){const top=scroll.getBoundingClientRect().top;return {sidebar:true,x:scroll.scrollLeft,y:scroll.scrollTop,anchors:libraryCards().filter(card=>{const r=card.getBoundingClientRect();return r.bottom>top&&r.top<top+scroll.clientHeight;}).map(card=>({directory:card.dataset.directory,top:card.getBoundingClientRect().top-top}))};}
  return { x: window.scrollX, y: window.scrollY,
    anchors: libraryCards().filter(card => {
      const rect = card.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < window.innerHeight;
    }).map(card => ({ directory: card.dataset.directory, top: libraryCardViewportTop(card) })) };
}
function restoreLibraryViewport(viewport) {
  if (!viewport) return;
  if(viewport.sidebar){const scroll=$('#library-sidebar-scroll');if(!scroll)return;const cards=new Map(libraryCards().map(card=>[card.dataset.directory,card])),anchor=viewport.anchors.find(item=>cards.has(item.directory));const y=viewport.y<=0?0:anchor?scroll.scrollTop+cards.get(anchor.directory).getBoundingClientRect().top-scroll.getBoundingClientRect().top-anchor.top:viewport.y;scroll.scrollTo({left:viewport.x,top:Math.max(0,y),behavior:'instant'});return;}
  const cards = new Map(libraryCards().map(card => [card.dataset.directory, card]));
  const anchor = viewport.anchors.find(item => cards.has(item.directory));
  const y = viewport.y <= 0 ? 0 : anchor ? window.scrollY + libraryCardViewportTop(cards.get(anchor.directory)) - anchor.top : viewport.y;
  window.scrollTo({ left: viewport.x, top: Math.max(0, y), behavior: 'instant' });
}
function updateLibraryCards(games) {
  const existing = new Map(libraryCards().map(card => [normalizedUiPath(card.dataset.directory), card]));
  const wanted = new Set(games.map(game => keyFor(game)));
  // Keep the grid attached while patching. Clearing it first clamps the page
  // scroll height and reloads every image even when only one game changed.
  for (const [key, card] of existing) if (!wanted.has(key)) card.remove();
  games.forEach((game, index) => {
    const key = keyFor(game);
    const signature = JSON.stringify([activeTab, gameDisplayName(game), artworkPreviewUrl(artworkEntry(game, 'cover')),
      isPageSelected(game), pageSelectable(game, activeTab), game.nativeScanUnconfirmed === true]);
    let card = existing.get(key);
    if (!card || card._renderSignature !== signature) {
      const replacement = createCard(game);
      replacement._renderSignature = signature;
      if (card?.isConnected) card.replaceWith(replacement);
      card = replacement;
    } else {
      card._setGame(game);
      applyScrapeCardState(card, game);
      card.classList.toggle('current-card', currentCardDirectory === key);
    }
    if (library.children[index] !== card) library.insertBefore(card, library.children[index] || null);
  });
  library._renderedTab = activeTab;
}
function renderLibrary() {
  syncOpenEditorMedia();
  if(libraryRenderAllowed()&&selectedActionGame&&!$('#edit-modal').classList.contains('hidden'))renderEditorOperationState();
  return withLibraryPathLookups(()=>{
  const previousGames=libraryRenderGames,previousSnapshot=libraryRenderSnapshot;
  libraryRenderGames=mergedGames();libraryRenderSnapshot=snapshot;
  try {
  renderMediaDownloads(snapshot.mediaDownloads,{currentSnapshot:true});
  const viewport = captureLibraryViewport();
  const focusedDescriptor = libraryFocusDescriptor(document.activeElement) || libraryFocusMemory;
  const games = mergedGames(); const counts = categoryCounts(games);
  const retainedNative = retainedNativeSteamCards(games);
  counts['native-steam'] += retainedNative.length;
  ensureNativeSteamTab();
  $('#count-not-in-steam').textContent = formatCount(counts['not-in-steam']); $('#count-in-steam').textContent = formatCount(counts['in-steam']); $('#count-native-steam').textContent = formatCount(counts['native-steam']); $('#count-unclassified').textContent = formatCount(counts.unclassified); $('#count-non-game').textContent = formatCount(counts['non-game']); $('#library-subtitle').textContent = libraryText(`${formatCount(games.length)} 项目 · 已确认 ${formatCount(games.filter(game => game.status === 'ready').length)} 主程序`);
  document.querySelectorAll('.page-tab').forEach(tab => tab.classList.toggle('active', tab.dataset.tab === activeTab)); const inSteam = activeTab === 'in-steam'; const nativeSteam = activeTab === 'native-steam'; const notInSteam = activeTab === 'not-in-steam'; document.querySelector('.steam-target-copy')?.classList.add('hidden'); document.querySelector('.steam-bar')?.classList.remove('hidden'); $('#commit-button').classList.toggle('hidden', inSteam || nativeSteam); $('#delete-button').classList.toggle('hidden', !inSteam); $('#commit-button').innerHTML = libraryControls(`点击加入 <span class="count-label">${formatSelectedCount(selectedPageCount())}</span>`); $('#commit-button').disabled = inSteam || nativeSteam || selectedReadyCount() === 0; $('#commit-button').title = libraryText(nativeSteam ? '原生 Steam 游戏不能通过自定义库重复导入' : '加入当前页中已选中的项目（SteamID、封面和壁纸可为空）'); $("#in-steam-limitation").classList.add("hidden"); syncPageSelectionControls(); renderRoots(); renderSteamRuntimeState();
  const deletable=inSteam?selectedConfirmedBatchSteamCards().size:0;
  $('#delete-button').innerHTML=libraryControls(`点击删除 <span class="count-label">${formatSelectedCount(deletable)}</span>`);
  $('#delete-button').disabled=deletable===0;
  renderArtworkRefreshControl();syncLibraryScanControl();
  renderSteamTarget();
  if (nativeSteam && snapshot.library?.nativeSteamInstallationUnavailable === true) {
    $('#library-subtitle').textContent = libraryText(`已确认 ${formatCount(counts['native-steam'] - retainedNative.length)} · 待确认 ${formatCount(retainedNative.length)}`);
  }
  const visible = games.filter(game => category(game) === activeTab && librarySidebarMatches(game));
  if (nativeSteam) for (const game of retainedNative) if (librarySidebarMatches(game)) visible.push(game);
  updateLibraryCards(visible);
  $('#empty').classList.toggle('hidden', visible.length !== 0); library.classList.toggle('hidden', visible.length === 0);
  if (libraryRenderAllowed() && !$('#library-view').classList.contains('hidden') && !libraryModalOpen()) {
    const remembered = resolveLibraryFocusDescriptor(focusedDescriptor);
    if (remembered && remembered !== document.activeElement) focusWorkspaceElement(remembered, false);
    else if (!$('#library-view').contains(document.activeElement) || !isVisuallyPresent(document.activeElement)) focusWorkspaceElement(libraryFocusFallback(), false);
  }
  // Restore synchronously before paint. An older animation-frame callback
  // must never move the view after the user has already scrolled again.
  restoreLibraryViewport(viewport);
  syncUpdateSteamArtworkButton();
  syncLibrarySidebar();
  resumeEditorArtworkPresentation();
  } finally {libraryRenderGames=previousGames;libraryRenderSnapshot=previousSnapshot;}
  });
}
function candidateDataFor(game) {
  const key = normalizedUiPath(game.primaryExecutable);
  const direct = snapshot.identityCandidates?.[key];
  if (direct?.candidates) return direct.candidates;
  const normalized = Object.entries(snapshot.identityCandidates || {}).find(([candidateKey, value]) =>
    normalizedUiPath(candidateKey) === key || normalizedUiPath(value.executable) === key);
  return normalized?.[1]?.candidates || [];
}
function candidatePreview(candidate) {
  if (candidate.preview) return `<img src="${escapeHtml(candidate.preview)}" alt="${escapeHtml(candidate.name || '候选')} 封面" loading="lazy">`;
  return `<span class="candidate-initials">${escapeHtml(initials(candidate.name))}</span>`;
}
function renderIdentityCandidates(game) {
  const section = $('#identity-candidates');
  const list = $('#identity-candidate-list');
  if (!section || !list) return;
  const candidates = candidateDataFor(game).filter(candidate => candidate && candidate.name).slice(0, 5);
  list.replaceChildren();
  section.classList.toggle('hidden', candidates.length === 0);
  for (const candidate of candidates) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'identity-candidate-card';
    const idText = candidate.steamAppId ? `Steam AppID ${candidate.steamAppId}` : (candidate.igdbId ? `IGDB ID ${candidate.igdbId}` : '无直接 ID');
    card.innerHTML = `<span class="candidate-cover">${candidatePreview(candidate)}</span><span class="candidate-copy"><strong>${escapeHtml(candidate.name)}</strong><span>${escapeHtml(idText)} · ${escapeHtml(candidate.provider || '候选')}</span><span>疑似度 ${(Number(candidate.score || 0) * 100).toFixed(0)}%</span></span><span class="candidate-use">选择</span>`;
    card.addEventListener('click', () => identifyCandidate(candidate));
    list.appendChild(card);
  }
}
function renderIdentityNameCandidates(game) {
  const select = $('#identity-name-candidates');
  if (!select) return;
  select.disabled = nativeEditorMissingPrimary(game);
  const candidates = Array.isArray(game?.candidates) ? game.candidates.filter(item => item && item.path && item.role !== 'mod-manager') : [];
  const native = isNativeSteamGame(game);
  const displayTitle = value => native ? value : repairLegacyTitleText(value);
  const idsByTitle = new Map();
  for (const item of candidateDataFor(game)) {
    if (!item?.name) continue;
    const label = displayTitle(item.name);
    if (!label) continue;
    const title = String(label).toLocaleLowerCase();
    // Repaired labels can expose a conflict, but never establish identity.
    const id = label === item.name ? String(item.steamAppId || item.appId || item.storefrontAppId || item.canonicalAppId || '') : '';
    if (!idsByTitle.has(title)) idsByTitle.set(title, id);
    else if (idsByTitle.get(title) !== id) idsByTitle.set(title, '');
  }
  const linkedAppId = name => idsByTitle.get(String(name).toLocaleLowerCase()) || '';
  const primary = repairLegacyTitleText(game.primaryProductName) || displayTitle(game.steam?.formalName) || repairLegacyTitleText(game.steam?.suggestedName);
  const rows = [];
  if (primary) rows.push({ name: primary, rank: 0, source: '产品名', steamAppId: linkedAppId(primary) });
  const product = candidates.filter(item => item.productName || item.fileDescription).sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  for (const item of product) {
    const name = repairLegacyTitleText(item.productName || item.fileDescription);
    if (name && !rows.some(row => row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) rows.push({ name, rank: 1, source: item.productName ? 'EXE 产品名' : 'EXE 描述', path: item.relativePath || item.path, steamAppId: linkedAppId(name) });
  }
  for (const item of candidates) {
    const name = item.relativePath || item.path;
    if (name && !rows.some(row => row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) rows.push({ name, rank: 2, source: '包内 EXE', path: name, steamAppId: linkedAppId(name) });
  }
  select.replaceChildren();
  const empty = document.createElement('option'); empty.value = ''; empty.textContent = libraryText('选择名称候选…'); select.appendChild(empty);
  select._nameRows = rows.slice(0, 20);
  for (const row of select._nameRows) { const option = document.createElement('option'); option.value = row.name; option.textContent = row.name; select.appendChild(option); }
  select.value = '';
  refreshWorkspaceDropdown(select);
}
function cloneEditGame(game) { return JSON.parse(JSON.stringify(game || {})); }
function editorIdentityName(game) { const {formal,directory}=projectedGameNames(game); return String(repairLegacyTitleText(game?.override?.name) || (formal&&!executableLikeName(formal)?formal:'') || repairLegacyTitleText(game?.steam?.suggestedName) || repairLegacyTitleText(game?.primaryProductName) || directory || ''); }
function editorPrimaryBaselines(game) {
  const current=normalizedUiPath(game.primaryExecutable);
  const paths=new Map([[current,game.primaryExecutable]]);
  if(!isNativeSteamGame(game))for(const candidate of game.candidates||[]){
    if(paths.size===13)break; // The editor renders at most 12 candidates plus the current primary.
    const key=normalizedUiPath(candidate?.path);
    if(key&&candidate.role!=='mod-manager'&&!paths.has(key))paths.set(key,candidate.path);
  }
  const aliases=new Map([...paths.keys()].map(key=>[key,[]]));
  const overrides=snapshot.manualOverrides||{};
  for(const [spelling,row] of Object.entries(overrides.items||{})){
    if(spelling&&isWorkspaceRecord(row))aliases.get(normalizedUiPath(spelling))?.push([spelling,row]);
  }
  const appId=isNativeSteamGame(game)?String(game.nativeSteamAppId||''):'';
  const baselines={};
  for(const [key,executable] of paths){
    const rows=aliases.get(key),saved=manualOverride(executable),nativeId=key===current?appId:'';
    baselines[key]={name:saved.name||'',identity:editorManualIdentity(saved),
      artwork:editorArtworkBaseline(key,rows,nativeId,overrides.nativeCovers?.[nativeId]),
      launch:editorCandidateLaunchBaseline(key,rows)};
  }
  return baselines;
}
function editorCandidateLaunchBaseline(executable,aliases){
  const configured=aliases.filter(([,row])=>Object.hasOwn(row,'launchConfiguration'));
  if(!configured.length)return null;
  const exact=configured.find(([key])=>key===executable);
  if(exact)return isWorkspaceRecord(exact[1].launchConfiguration)?exact[1].launchConfiguration:undefined;
  const prior=configured[0][1].launchConfiguration;
  if(isWorkspaceRecord(prior)&&configured.every(([,row])=>JSON.stringify(row.launchConfiguration)===JSON.stringify(prior)))return prior;
}
function draftFor(game) {
  const cloned = cloneEditGame(game);
  cloned.override = { ...(cloned.override || {}) };
  cloned.override.artwork = { ...(cloned.override.artwork || {}) };
  const bucket=manualBucket(game),primaryBaselines=editorPrimaryBaselines(game);
  return { game: cloned, mediaDataRoot: normalizedUiPath(snapshot.dataRoot), original: cloneEditGame(game), originalBucket: bucket, bucket, bucketEdits: 0, artworkDirty: false, artworkChanged: { cover: false, long: false, wallpaper: false }, identityDirty: false, primaryDirty: false,
    identityBaseline: {name:editorIdentityName(game).trim(),steamId:String(formalSteamAppId(game)||'')},nameEdits:0,steamIdEdits:0,launchEdits:0,primaryEdits:0,
    artworkBaseline:primaryBaselines[normalizedUiPath(game.primaryExecutable)].artwork,primaryBaselines,artworkEdits:0,launchPatch:{},
    bucketRows:editorBucketRows(snapshot.config?.manualBuckets,keyFor(game),new Set(Object.keys(primaryBaselines))) };
}
function canConfigureEditLaunch(game) {
  return Boolean(game?.gameDirectory&&game?.primaryExecutable&&!game.mediaOnly&&!isNativeSteamGame(game));
}
function editorSteamPlanRow(game) {
  const key=keyFor(game),executable=normalizedUiPath(game?.primaryExecutable);
  return key&&executable&&snapshot.steamPlan?.items?.find(item=>keyFor(item)===key&&normalizedUiPath(item.primaryExecutable)===executable);
}
function editorSteamPlanStatus(game) {
  return editorSteamPlanRow(game)?.status ?? game?.steam?.status;
}
function canUpdateEditSteamLaunch(game, status = editorSteamPlanStatus(game)) {
  return canConfigureEditLaunch(game)&&['already-in-steam','added-to-steam'].includes(status);
}
function editorSteamMembership() {
  const game=editDraft?.original;
  if(!game||editDraft.mediaDataRoot!==normalizedUiPath(snapshot.dataRoot))return 'unknown';
  return steamMembershipForRecord(game);
}
function steamMembershipForRecord(game) {
  if(!game)return 'unknown';
  if(isNativeSteamGame(game))return 'native';
  if(game.mediaOnly)return 'not-applicable';
  // The Host uses an empty string for cancellation and null for success.
  if(!canConfigureEditLaunch(game)||snapshot.readOnly||snapshot.steamPlanReadPending||snapshot.steamPlanError!=null||
    snapshot.steamPlan?.ownershipConfirmed===false||snapshot.steamAccounts?.steamStatus==='error'||
    snapshot.dataValidationWarnings?.includes('steamPlan.items'))return 'unknown';
  const key=keyFor(game),exe=normalizedUiPath(game.primaryExecutable);
  const scanned=snapshot.library?.games?.find(item=>keyFor(item)===key);
  if(!scanned||normalizedUiPath(scanned.primaryExecutable)!==exe)return 'unknown';
  if(isNativeSteamGame(scanned))return 'native';
  const row=editorSteamPlanRow(game);
  if(!row)return 'unknown';
  if(isNativeSteamGame(row)||row.steamOwnership==='native-steam'||row.status==='steam-native')return 'native';
  if(steamShortcutStatusConflicted(row.status))return 'conflict';
  if(canUpdateEditSteamLaunch(game,row.status))return snapshot.steamAccounts?.unavailableAccounts?.length?'joined-account-unavailable':'joined';
  if(snapshot.steamPlanSource==='local-scrape-fallback'||snapshot.steamAccounts?.unavailableAccounts?.length)return 'unknown';
  return row.status?'absent':'unknown';
}
const editorSteamMembershipLabels={joined:['已加入','steam'],'joined-account-unavailable':['已加入 · 部分 Steam 账户无法读取，暂不能移出','warn'],absent:['未加入','muted-badge'],native:['原生 Steam','native-steam'],
  conflict:['卡片冲突','warn'],unknown:['未确认','warn'],'not-applicable':['不适用','muted-badge']};
function editorShortcutLifetimeTarget() {
  const game = editDraft?.original;
  const plan = snapshot.steamPlan;
  if (!game || !snapshot.shortcutLifetimePlanFresh || snapshot.steamPlanReadPending ||
      snapshot.dataValidationWarnings?.length || editorSteamMembership() !== 'joined') return null;
  const row = editorSteamPlanRow(game);
  const { accountId, shortcutsVdf } = plan;
  const appid = row?.shortAppId, gameid = row?.longAppId;
  const restore = row?.shortcutLifetime === 'managed';
  if (row?.status !== 'already-in-steam' || (!restore && (row.shortcutLifetime !== 'ordinary' ||
      snapshot.shortcutLifetimeApplyAvailable !== true))) return null;
  if (typeof accountId !== 'string' || !/^[1-9][0-9]{0,9}$/.test(accountId) || BigInt(accountId) > 0xffffffffn ||
      typeof appid !== 'string' || !/^[1-9][0-9]{9}$/.test(appid) || BigInt(appid) < 0x80000000n || BigInt(appid) > 0xffffffffn ||
      typeof gameid !== 'string' || gameid !== ((BigInt(appid) << 32n) | 0x02000000n).toString() ||
      typeof shortcutsVdf !== 'string' || !shortcutsVdf) return null;
  const matches = accounts => {
    const rows = accounts?.filter(account => account.accountId === accountId);
    return rows?.length === 1 && rows[0].realSteamTarget === true && rows[0].shortcutsVdfExists === true && !rows[0].readError &&
      normalizedUiPath(rows[0].shortcutsVdf) === normalizedUiPath(shortcutsVdf);
  };
  const discovery = currentSteamAccountDiscovery();
  if (!matches(snapshot.steamAccounts?.accounts) || (discovery && !matches(discovery.accounts))) return null;
  return { restore, accountId, appid, gameid, shortcutsVdf, originalExecutable: game.primaryExecutable };
}
function renderEditorShortcutLifetime() {
  const button = $('#edit-steam-shortcut-lifetime');
  const target = editorShortcutLifetimeTarget();
  const wasFocused = document.activeElement === button;
  button.classList.toggle('hidden', !target);
  button.disabled = !target || Boolean(editorShortcutLifetimeRequest) ||
    ['queued','running'].includes(activeCardOperation(editDraft?.original)?.phase);
  button.textContent = libraryText(target?.restore ? '还原 Steam 启动方式' : '修复 Steam 运行状态');
  if (!target && wasFocused && libraryRenderAllowed() && activeWorkspaceModal() === $('#edit-modal'))
    focusWorkspaceElement($('#edit-back-button'));
}
function renderEditorSteamMembership() {
  const state=editorSteamMembership(),[text,tone]=editorSteamMembershipLabels[state];
  const status=$('#edit-steam-membership'),remove=$('#edit-remove-from-steam');
  if(status.textContent!==libraryText(text))status.textContent=libraryText(text);
  status.className='badge '+tone;
  const canRemove=state==='joined'&&!['queued','running'].includes(activeCardOperation(editDraft?.original)?.phase);
  const needsFocus=!canRemove&&(document.activeElement===remove||busyReturnFocus===remove);
  remove.classList.toggle('hidden',state!=='joined');
  remove.disabled=!canRemove;
  renderEditorShortcutLifetime();
  if(needsFocus){
    const target=workspaceDropdownTriggerForSelect($('#edit-bucket-select'))||$('#edit-back-button');
    if(busyReturnFocus===remove)busyReturnFocus=target;
    else if(libraryRenderAllowed()&&activeWorkspaceModal()===$('#edit-modal'))focusWorkspaceElement(target);
  }
}
function canRepairEditorSteamArtwork() {
  const game=selectedActionGame;
  return Boolean(editDraft&&['joined','joined-account-unavailable'].includes(editorSteamMembership())&&
    !editDraft.primaryDirty&&!editDraft.artworkDirty&&!Object.values(artworkDraft.dirty).some(Boolean)&&
    !['queued','running'].includes(activeCardOperation(game)?.phase));
}
function editorMissingSteamArtwork() {
  const game=editDraft?.original;
  if(!['joined','joined-account-unavailable'].includes(editorSteamMembership())||
    snapshot.steamPlanCacheOnly||snapshot.steamArtworkViewStale===true||snapshot.steamPlanSource==='local-scrape-fallback'||
    normalizedUiPath(selectedActionGame?.primaryExecutable)!==normalizedUiPath(game?.primaryExecutable))return '';
  return missingSteamStaticArtwork(editorSteamPlanRow(game)).map(slot=>steamAddStaticSlots[slot]).join('、');
}
function canRemoveEditorRecord() {
  const game=editDraft?.original;
  return Boolean(!snapshot.readOnly&&!snapshot.steamWriteViewUnavailable&&game?.gameDirectory&&!game.mediaOnly&&!game.nativeScanUnconfirmed&&
    editDraft.mediaDataRoot===normalizedUiPath(snapshot.dataRoot)&&
    !['queued','running'].includes(activeCardOperation(game)?.phase));
}
function canCombineEditorRecordAndSteamRemoval() {
  return canRemoveEditorRecord()&&canCombineRecordAndSteamRemoval(editDraft.original,true);
}
function canCombineRecordAndSteamRemoval(game,allowConflict) {
  if(snapshot.steamRemovalViewStale===true||snapshot.steamPlanCacheOnly||snapshot.steamPlanSource==='local-scrape-fallback'||
    snapshot.steamAccounts?.unavailableAccounts?.length||['queued','running'].includes(activeCardOperation(game)?.phase))return false;
  const state=steamMembershipForRecord(game);
  // A generic conflict may still be removable by exact EXE across accounts.
  // A malformed same-EXE record is an explicit refusal in the Worker.
  return state==='joined'||(allowConflict&&state==='conflict'&&editorSteamPlanRow(game)?.reason!=='incomplete-steam-shortcut-record');
}
async function confirmCombinedRemovalSteamExit(current,feedback) {
  const preflight=await invoke('steamCommitPreflight');
  if(!current())return null;
  const running=preflight?.steamRunning,client=captureSteamClient(preflight);
  applySteamRuntimeState(preflight);
  if(running===false)return {};
  if(running!==true||!client)throw new Error('无法确认 Steam 运行状态或当前实例，本次未删除。');
  const canClose=()=>current()&&steamClientCurrent(client);
  feedback.retire();
  const confirmed=await askConfirm('关闭 Steam 并删除',
    '确认后会先正常退出 Steam，再删除匹配的快捷方式和本地库记录。不会删除游戏文件。',
    '关闭 Steam 并删除',{current:canClose,onUserAccept:feedback.accept});
  return confirmed&&canClose()?{forceCloseSteam:true,steamClient:client}:null;
}
async function requestEditorRecordRemoval() {
  if(!canRemoveEditorRecord())return;
  const original=editDraft.original,key=keyFor(original),epoch=editPresentationEpoch;
  const context=captureSteamActionContext();
  const stillEditing=()=>steamActionContextCurrent(context)&&epoch===editPresentationEpoch&&keyFor(editDraft?.original||{})===key;
  const current=()=>stillEditing()&&canRemoveEditorRecord();
  const withSteam=canCombineEditorRecordAndSteamRemoval();
  const text=`${gameDisplayName(original)}\n${original.gameDirectory}\n\n删除自定义游戏库记录及本地配置，保留恢复备份。不会删除游戏文件或启动脚本。`;
  const feedback=createLibraryGameRemovalFeedback(context,stillEditing);
  try {
  const choice=await askConfirm('删除游戏库记录',text+(withSteam?'\n也可同时移除各账户明确匹配的非 Steam 快捷方式。Steam 正在运行时会另行确认退出。':'\n不会修改 Steam。'),
    '仅删库记录',{current,alternativeLabel:withSteam?'同时从 Steam 移除':'',onUserAccept:feedback.accept});
  if(!choice||!current())return;
  if(choice==='alternative'&&!canCombineEditorRecordAndSteamRemoval()){
    showNotice('Steam 状态已变化，未删除任何记录。请重新确认。',true,libraryNotice);
    return;
  }
  const args={gameDirectory:original.gameDirectory,expectedPrimaryExecutable:original.primaryExecutable||'',
    fromLibraryCard:true,removeSteamShortcut:choice==='alternative'};
  if(args.removeSteamShortcut){
    const canProceed=()=>current()&&canCombineEditorRecordAndSteamRemoval();
    try {
      const authorization=await confirmCombinedRemovalSteamExit(canProceed,feedback);
      if(!authorization||!canProceed())return;
      Object.assign(args,authorization);
    }catch(error){if(stillEditing())showSteamRemovalNotice(error?.message||String(error),true,context.dataRoot);return;}
  }
  await runBusy('removeGame','正在删除游戏库记录',original.gameDirectory,args,'已删除游戏库记录。',()=>{
    if(stillEditing())closeEdit();
  },feedback);
  } finally { feedback.retire(); }
}
function joinedArtworkCardKey(row) {
  const grid=normalizedUiPath(row?.gridDirectory),shortId=row?.shortAppId,longId=row?.longAppId;
  return grid&&typeof shortId==='string'&&/^\d+$/.test(shortId)&&typeof longId==='string'&&/^\d+$/.test(longId)
    ? JSON.stringify([grid,shortId,longId]) : '';
}
function applyJoinedEditorArtworkRepair(result, owner) {
  if(!owner.current()||!owner.card||result.steamArtworkViewStale!==false)return;
  const game=selectedActionGame;
  if(joinedArtworkCardKey(game.steam)!==owner.card)return;
  const rows=(result.steamPlan?.items||[]).filter(row=>keyFor(row)===owner.key&&normalizedUiPath(row.primaryExecutable)===owner.executable);
  if(rows.length!==1||!['already-in-steam','added-to-steam'].includes(rows[0].status)||joinedArtworkCardKey(rows[0])!==owner.card)return;
  const previews={...game.steam.artworkPreview};
  for(const slot of ['tall','long','hero']){
    const next=rows[0].artworkPreview?.[slot];
    if(isWorkspaceRecord(next))previews[slot]=structuredClone(next);
    else delete previews[slot];
  }
  game.steam={...game.steam,artworkPreview:previews};
  editDraft.original.steam={...editDraft.original.steam,artworkPreview:previews};
  const inherited=artworkDraftFromGame(game);
  for(const slot of ['cover','long','wallpaper']){
    if(artworkDraft.dirty[slot]||editDraft.artworkChanged[slot]||artworkDraft[slot]?.state!=='inherit')continue;
    artworkDraft[slot]=inherited[slot];
    artworkPageBase[slot]={...inherited[slot]};
  }
  renderArtworkDraft();
}
function editorLaunchConfiguration(game) {
  const item=game?.override?.launchConfiguration;
  const field=name=>typeof item?.[name]==='string'?item[name]:'';
  const mode=['direct','auto','manual'].includes(item?.mode)?item.mode:
    game?.steam?.steamMembershipSource==='game-launch-script'||game?.steam?.launchScript?'auto':'direct';
  return {mode,source:field('source'),workingDirectory:field('workingDirectory'),command:field('command')};
}
function editLaunchArgs(game) {
  return {gameDirectory:game.gameDirectory,executable:game.primaryExecutable};
}
function editLaunchFeedback(message='') {
  const node=$('#edit-launch-feedback');node.textContent=libraryText(message);node.classList.toggle('hidden',!message);
}
function renderEditLaunch(game) {
  const supported=canConfigureEditLaunch(game);
  $('#edit-launch-fields').classList.toggle('hidden',!supported);
  const config=editorLaunchConfiguration(game),advanced=supported&&config.mode!=='direct';
  $('#edit-launch-open').classList.toggle('hidden',!advanced);
  $('#identity-form .edit-actions').classList.toggle('has-launch-file',advanced);
  if(!supported)return;
  const select=$('#edit-launch-mode'),manual=config.mode==='manual';
  select.value=config.mode;refreshWorkspaceDropdown(select);
  $('#edit-launch-source-fields').classList.toggle('hidden',config.mode!=='auto');
  $('#edit-launch-manual-fields').classList.toggle('hidden',!manual);
  const path=config.source||game.primaryExecutable;
  $('#edit-launch-source').textContent=path;
  $('#edit-launch-source').title=path;
  $('#edit-launch-reset').disabled=!config.source&&!config.workingDirectory;
  const input=$('#edit-launch-command');if(input.value!==config.command)input.value=config.command;
}
function changeEditLaunch(change) {
  if(!editDraft||!canConfigureEditLaunch(editDraft.game))return;
  const game=editDraft.game;
  Object.assign(editDraft.launchPatch,change);
  game.override.launchConfiguration={...editorLaunchConfiguration(game),...change};
  ++editDraft.launchEdits;
  renderEditLaunch(game);editLaunchFeedback('启动配置尚未保存。');
}
let editLaunchMenu=null;
function closeEditLaunchMenu(restoreFocus=true) {
  if(!editLaunchMenu)return false;
  editLaunchMenu=null;
  $('#edit-launch-modal').classList.add('hidden');$('#edit-modal').inert=false;
  const opener=$('#edit-launch-open');opener.setAttribute('aria-expanded','false');
  if(restoreFocus)focusWorkspaceElement(opener);
  return true;
}
function renderEditLaunchMenu(owner,result=null,message='') {
  if(editLaunchMenu!==owner)return;
  owner.fileState=result?.fileState||owner.fileState;
  const present=owner.fileState==='present',missing=owner.fileState==='missing',empty=owner.fileState==='empty';
  const main=$('#edit-launch-main'),update=$('#edit-launch-update'),remove=$('#edit-launch-delete');
  main.textContent=libraryText(present?'编辑':'新建');main.disabled=owner.busy||!(present||missing);
  update.disabled=owner.busy||!(present||empty);remove.disabled=owner.busy||!present;
  if(typeof result?.script==='string'){owner.script=result.script;$('#edit-launch-script').textContent=result.script;}
  $('#edit-launch-status').textContent=libraryText(message||(present?'已有启动文件':missing?'尚无启动文件':empty?'启动文件为空':owner.fileState==='unavailable'?'启动文件不可用':'正在读取…'));
}
function editLaunchSavePending(draft) {
  return draft.launchEdits||currentRootCardTask(editorSaveTasks.get(keyFor(draft.game)))?.phase==='running';
}
function editLaunchMenuCurrent(owner) {
  return editLaunchMenu===owner&&editDraft===owner.draft&&selectedActionGame===owner.draft.game&&
    owner.draft.mediaDataRoot===normalizedUiPath(snapshot.dataRoot)&&!owner.draft.primaryDirty&&!editLaunchSavePending(owner.draft);
}
async function openEditLaunchMenu() {
  const game=selectedActionGame,draft=editDraft;
  if(!canConfigureEditLaunch(game)||draft?.game!==game||editorLaunchConfiguration(game).mode==='direct'||editLaunchMenu)return;
  if(draft.mediaDataRoot!==normalizedUiPath(snapshot.dataRoot)){editLaunchFeedback('游戏库目录已变化，请重新打开这张卡片。');return;}
  if(draft.primaryDirty){editLaunchFeedback('请先保存真实游戏主程序，再管理启动文件。');return;}
  if(editLaunchSavePending(draft)){editLaunchFeedback('请先保存启动配置，再管理启动文件。');return;}
  const owner={args:editLaunchArgs(game),draft,busy:true,fileState:''};
  editLaunchMenu=owner;
  $('#edit-launch-script').textContent='';
  $('#edit-launch-modal').classList.remove('hidden');$('#edit-modal').inert=true;
  $('#edit-launch-open').setAttribute('aria-expanded','true');renderEditLaunchMenu(owner);
  focusWorkspaceElement($('#edit-launch-cancel'));
  try{
    const result=await invoke('launchFileState',owner.args);
    if(!editLaunchMenuCurrent(owner)){if(editLaunchMenu===owner)closeEditLaunchMenu();return;}
    owner.busy=false;renderEditLaunchMenu(owner,result);
    if(editLaunchMenu===owner&&document.activeElement===$('#edit-launch-cancel')){
      const first = $('#edit-launch-main').disabled ? $('#edit-launch-update') : $('#edit-launch-main');
      if(!first.disabled)focusWorkspaceElement(first);
    }
  }catch(error){owner.busy=false;renderEditLaunchMenu(owner,null,error.message);}
}
function libraryInteractionMessage(command,args={},actionPower) {
  if(!libraryInteractionFeedbackAvailable)return false;
  try{window.chrome.webview.postMessage({id:0,command,arguments:args,...(actionPower?{actionPower}:{})});return true;}catch{return false;}
}
function beginLaunchFileFeedback(owner) {
  if(!editLaunchMenuCurrent(owner)||!libraryRenderAllowed()||!owner.script||!libraryInteractionFeedbackAvailable)return;
  const sequence=++libraryLaunchFileFeedbackSequence;
  if(libraryInteractionMessage('libraryLaunchFileFeedback',{sequence,committed:false}))owner.feedback=sequence;
}
function finishLaunchFileFeedback(owner,command,result,expectedScript) {
  const sequence=owner.feedback;owner.feedback=null;
  if(!sequence||!libraryRenderAllowed()||activeWorkspaceModal()!==$('#edit-launch-modal')||
     !expectedScript||normalizedUiPath(result?.script)!==normalizedUiPath(expectedScript)||result?.unchanged===true)return;
  const changed=command==='updateLaunchFile' ? result?.updated===true&&result.fileState==='present'&&typeof result.backup==='string'&&result.backup.length>0
    : command==='createLaunchFile' ? result?.created===true&&result.fileState==='present'
    : command==='deleteLaunchFile'&&result?.deleted===true&&result.fileState==='missing';
  if(changed)libraryInteractionMessage('libraryLaunchFileFeedback',{sequence,committed:true});
}
async function performEditLaunchFile(command,withFeedback=false) {
  const submit=bindWorkspaceActionInvoke();
  const owner=editLaunchMenu;if(!owner||owner.busy||owner.awaiting||activeWorkspaceModal()!==$('#edit-launch-modal'))return;
  const current=()=>editLaunchMenuCurrent(owner);
  const ensureCurrent=()=>{
    if(current())return true;
    if(editLaunchMenu===owner)closeEditLaunchMenu();
    return false;
  };
  if(!ensureCurrent())return;
  if(command==='editLaunchFile'&&owner.fileState!=='present')return;
  if(command==='createLaunchFile'&&owner.fileState!=='missing')return;
  const updating=command==='updateLaunchFile',deleting=command==='deleteLaunchFile',creating=command==='createLaunchFile';
  const script=owner.script;
  if(updating||deleting){
    if(deleting?owner.fileState!=='present':!['present','empty'].includes(owner.fileState))return;
    owner.awaiting=true;
    let accepted;
    try{
      const options={current,onUserAccept:()=>beginLaunchFileFeedback(owner)};
      accepted=deleting
        ? await askConfirm('删除启动文件 VBS','只删除本游戏的 StartGame.vbs。Steam 卡片仍在引用时不会删除。','删除',options)
        : await askConfirm('更新启动文件 VBS','按已保存的配置重新生成 StartGame.vbs，手动编辑过的内容将替换并保留备份。引用此文件的 Steam 卡片下次启动将使用新脚本。','更新',options);
    }finally{owner.awaiting=false;}
    if(!ensureCurrent()||!accepted||owner.busy)return;
  }
  const args={...owner.args};
  if(creating||updating||deleting){
    if(script)args.expectedScript=script;
    args.editorExpectedLaunch=owner.draft.original.override?.launchConfiguration??null;
  }
  if(creating||updating)args.configuration=editorLaunchConfiguration(owner.draft.game);
  if(creating&&withFeedback)beginLaunchFileFeedback(owner);
  owner.busy=true;renderEditLaunchMenu(owner,null,'正在处理…');
  try{
    const result=await submit(command,args);
    if(!ensureCurrent())return;
    finishLaunchFileFeedback(owner,command,result,script);
    owner.busy=false;renderEditLaunchMenu(owner,result,result?.updated?'已更新启动文件。旧文件备份：'+result.backup:result?.unchanged?'启动文件已是当前配置。':result?.created?'已生成启动文件。':result?.deleted?'已删除启动文件。':command==='editLaunchFile'?'已交给文本编辑器。':'已沿用已有文件，未覆盖。');
  }catch(error){
    owner.feedback=null;
    if(!ensureCurrent())return;
    let state,message=error?.message||String(error);
    // The file may have changed after the menu opened. Recheck once without repeating the action.
    try{state=await invoke('launchFileState',owner.args);}catch{}
    if(!ensureCurrent())return;
    if(!['present','missing','empty','unavailable'].includes(state?.fileState)){
      state={fileState:'unavailable'};message+=' 无法确认当前文件状态，请重新打开此菜单。';
    }
    owner.busy=false;renderEditLaunchMenu(owner,state,message);
  }
  if(editLaunchMenu===owner&&activeWorkspaceModal()===$('#edit-launch-modal')&&!visibleFocusables($('#edit-launch-modal')).includes(document.activeElement))
    focusWorkspaceElement($('#edit-launch-main').disabled?$('#edit-launch-cancel'):$('#edit-launch-main'));
}
$('#edit-launch-mode').addEventListener('change',event=>{
  const mode=event.target.value;
  if(!editDraft||!canConfigureEditLaunch(editDraft.game)||!['direct','auto','manual'].includes(mode)||
     editorLaunchConfiguration(editDraft.game).mode===mode)return;
  changeEditLaunch({mode});
  event.selectionChanged=true;
  if(event.workspaceTouchSelection&&libraryRenderAllowed())libraryInteractionMessage('librarySelectionFeedback');
});
$('#edit-launch-command').addEventListener('input',event=>changeEditLaunch({command:event.target.value}));
function resetEditLaunchSource(button) {
  if(!editDraft||editDraft.game!==selectedActionGame||!canConfigureEditLaunch(selectedActionGame)||
     !workspaceInputTarget(button)||activeWorkspaceModal()!==$('#edit-modal')||workspaceDropdownCurrent(openWorkspaceDropdownState))return false;
  const config=editorLaunchConfiguration(selectedActionGame);
  if(config.mode!=='auto'||!config.source&&!config.workingDirectory)return false;
  changeEditLaunch({source:'',workingDirectory:''});
  focusWorkspaceElement($('#edit-launch-pick'));
  return true;
}
$('#edit-launch-reset').addEventListener('click',event=>{
  const button=event.currentTarget,feedback=workspaceTouchFeedback(event,button)&&libraryRenderAllowed();
  if(resetEditLaunchSource(button)&&feedback)libraryInteractionMessage('librarySelectionFeedback');
});
let editLaunchPickerOwner=null;
function editLaunchPickerCurrent(owner) {
  if(!owner||owner!==editLaunchPickerOwner||editDraft!==owner.draft||selectedActionGame!==owner.draft.game||
     editPresentationEpoch!==owner.epoch||!steamActionContextCurrent(owner.context)||
     activeWorkspaceModal()!==$('#edit-modal')||workspaceDropdownCurrent(openWorkspaceDropdownState)||!workspaceInputTarget($('#edit-launch-pick'))||
     owner.draft.primaryEdits!==owner.primaryEdits||owner.draft.launchEdits!==owner.launchEdits||
     normalizedUiPath(selectedActionGame.primaryExecutable)!==owner.executable)return false;
  const config=editorLaunchConfiguration(selectedActionGame);
  return config.mode==='auto'&&Object.keys(config).every(field=>config[field]===owner.config[field]);
}
async function pickEditLaunchSource(button,withFeedback=false){
  const draft=editDraft,game=selectedActionGame,config=editorLaunchConfiguration(game);
  if(!draft||draft.game!==game||!canConfigureEditLaunch(game)||config.mode!=='auto'||
     activeWorkspaceModal()!==$('#edit-modal')||workspaceDropdownCurrent(openWorkspaceDropdownState)||!workspaceInputTarget(button)||
     editLaunchPickerCurrent(editLaunchPickerOwner))return;
  const feedback=Boolean(withFeedback&&libraryRenderAllowed()&&libraryInteractionFeedbackAvailable);
  const owner={draft,config,epoch:editPresentationEpoch,context:captureSteamActionContext(),executable:normalizedUiPath(game.primaryExecutable),
    primaryEdits:draft.primaryEdits,launchEdits:draft.launchEdits};
  editLaunchPickerOwner=owner;
  try{
    const args=editLaunchArgs(game);
    if(feedback)args.keyFeedback=true;
    const chosen=await invoke('pickLaunchFile',args);
    if(!editLaunchPickerCurrent(owner)||chosen?.cancelled||typeof chosen?.path!=='string'||!chosen.path)return;
    const path=normalizedUiPath(chosen.path),wrapper=normalizedUiPath(game.gameDirectory)+'\\startgame.vbs';
    if(path===wrapper){editLaunchFeedback('不能将生成的 StartGame.vbs 指向自身。');return;}
    if(path===normalizedUiPath(config.source)&&!config.workingDirectory)return;
    changeEditLaunch({source:chosen.path,workingDirectory:''});
    if(feedback&&libraryRenderAllowed()&&typeof chosen.launchPickerFeedbackToken==='string'&&/^[1-9][0-9]{0,19}$/.test(chosen.launchPickerFeedbackToken))
      libraryInteractionMessage('libraryLaunchPickerFeedback',{launchPickerFeedbackToken:chosen.launchPickerFeedbackToken,path:chosen.path});
  }catch(error){if(editLaunchPickerCurrent(owner))editLaunchFeedback(error.message);}
  finally{if(editLaunchPickerOwner===owner)editLaunchPickerOwner=null;}
}
$('#edit-launch-pick').addEventListener('click',event=>{
  const button=event.currentTarget;
  void pickEditLaunchSource(button,workspaceTouchFeedback(event,button));
});
$('#edit-launch-open').addEventListener('click',openEditLaunchMenu);
$('#edit-launch-main').addEventListener('click',event=>performEditLaunchFile(editLaunchMenu?.fileState==='present'?'editLaunchFile':'createLaunchFile',workspaceTouchFeedback(event,event.currentTarget)));
$('#edit-launch-update').addEventListener('click',()=>performEditLaunchFile('updateLaunchFile'));
$('#edit-launch-delete').addEventListener('click',()=>performEditLaunchFile('deleteLaunchFile'));
for(const id of ['edit-launch-close','edit-launch-cancel'])$('#'+id).addEventListener('click',()=>closeEditLaunchMenu());
$('#edit-launch-modal').addEventListener('click',event=>{if(event.target===event.currentTarget)closeEditLaunchMenu();});
function draftName() { return $('#identity-name')?.value.trim() || ''; }
function draftSteamId() { return $('#identity-steam-id')?.value.trim() || ''; }
function validSteamAppIdInput(value) { return /^[1-9]\d*$/.test(value) && Number(value) <= 2147483647; }
function syncIdentityDraft(field = '') {
  if(!editDraft?.game)return;
  if(field==='name')++editDraft.nameEdits;
  if(field==='steamId')++editDraft.steamIdEdits;
  const game=editDraft.game,name=draftName(),steamId=draftSteamId(),baseline=editDraft.identityBaseline;
  const nameChanged=name!==baseline.name||editDraft.nameEdits>0;
  const idChanged=steamId!==baseline.steamId||editDraft.steamIdEdits>0;
  game.override={...(game.override||{})};
  // Displayed defaults are not a manual override. A real input/candidate
  // action can still explicitly accept exactly the displayed value.
  if(nameChanged){if(name)game.override.name=name;else delete game.override.name;}
  if(isNativeSteamGame(game)){
    delete game.override.steamId;delete game.override.igdbId;delete game.override.idCleared;
  }else if(steamId&&idChanged){game.override.steamId=Number(steamId);delete game.override.igdbId;delete game.override.idCleared;}
  else if(!steamId&&(steamIdClearPending||game.override.idCleared===true)){delete game.override.steamId;game.override.idCleared=true;}
  editDraft.identityDirty=nameChanged||idChanged||steamIdClearPending;
  selectedActionGame=game;
  // An explicit video choice may preview a different, unsaved AppID. Changing
  // that draft again must not keep showing the previous draft's media.
  if(editDraft.wallpaperPreviewAppId){
    const appId=sharedWallpaperSearchAppId(game);
    if(editDraft.wallpaperPreviewAppId!==appId){
      const key='steam-'+appId;
      const cached=validSteamAppIdInput(appId)?snapshot.gameMedia?.entries?.[key]:null;
      const matches=cached?.key===key&&String(cached.appId)===appId&&!cached.deleted;
      const restored=matches?cached:editDraft.original.gameMedia;
      if(restored)game.gameMedia=structuredClone(restored);else delete game.gameMedia;
      if(matches)editDraft.wallpaperPreviewAppId=appId;
      else delete editDraft.wallpaperPreviewAppId;
    }
  }
}
function renderEditDraft(game = selectedActionGame) {
  if (!game) return;
  if(!libraryRenderAllowed()){
    cardOperationPending=true;cardOperationEditorPending=true;
    return;
  }
  const missingPrimary = nativeEditorMissingPrimary(game);
  $('#identity-name').disabled = Boolean(game.mediaOnly) || missingPrimary;
  $('#edit-search-game').disabled = missingPrimary;
  renderIdentityCandidates(game); renderIdentityNameCandidates(game);
  const [label, tone] = statusLabel(game);
  $('#edit-title').textContent = gameDisplayName(game); $('#edit-path').textContent = game.primaryExecutable || game.gameDirectory || '';
  $('#edit-status').className = `badge ${tone}`; $('#edit-status').textContent = libraryText(label);
  setBucketOptions(editDraft?.bucket || manualBucket(game));
  renderEditLaunch(game);
  renderArtworkDraft();
  renderEditorOperationState();
}
function cancelEditReturnFocus(){
  if(editReturnFocusFrame)cancelAnimationFrame(editReturnFocusFrame);
  editReturnFocusFrame=0;
}
function restoreEditReturnFocus(directory) {
  cancelEditReturnFocus();
  if (!directory || $('#library-view')?.classList.contains('hidden')) return false;
  currentCardDirectory=directory;libraryFocusMemory={type:'card',directory};
  if(!libraryRenderAllowed())return false;
  const card = libraryCards().find(item => String(item.dataset.directory || '').toLocaleLowerCase() === directory);
  if (!card) return false;
  const highlight=target=>libraryCards().forEach(item=>{const active=item===target;if(item.classList.contains('current-card')!==active)item.classList.toggle('current-card',active);});
  highlight(card);
  const epoch=silentRefreshEpoch;
  editReturnFocusFrame=requestAnimationFrame(() => {
    editReturnFocusFrame=0;
    if (libraryRenderAllowed()&&epoch===silentRefreshEpoch&&currentCardDirectory===directory&&$('#edit-modal')?.classList.contains('hidden')&&!libraryModalOpen()) {
      const latest = libraryCards().find(item => String(item.dataset.directory || '').toLocaleLowerCase() === directory);
      if (latest) {highlight(latest);focusLibraryCard(latest);}
    }
  });
  return true;
}
function focusEditModal() {
  const modal = $('#edit-modal');
  if (!modal) return false;
  const cover = modal.querySelector('#artwork-cover-preview');
  const preferred = (nativeCoverTarget(selectedActionGame) && cover) ||
    workspaceDropdownTriggerForSelect($('#edit-primary-select')) ||
    workspaceDropdownTriggerForSelect($('#edit-bucket-select')) ||
    cover;
  return focusModalItem(modal, preferred);
}
function refreshNativeArtworkForEdit(game) {
  if (!isNativeSteamGame(game) || !game.primaryExecutable) return;
  const owner={epoch:editPresentationEpoch,key:keyFor(game),executable:normalizedUiPath(game.primaryExecutable),appId:formalSteamAppId(game)};
  nativeArtworkRefreshOwner=owner;
  const current=()=>nativeArtworkRefreshOwner===owner&&owner.epoch===editPresentationEpoch&&selectedActionGame&&keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable)===owner.executable;
  return invoke('refreshNativeArtwork', { executable: game.primaryExecutable }).then(result => {
    if(!current()||normalizedUiPath(result?.dataRoot||'')!==normalizedUiPath(snapshot?.dataRoot||''))return;
    const belongs=item=>{
      if(normalizedUiPath(item.primaryExecutable)!==owner.executable)return false;
      if(typeof item.gameDirectory==='string'&&item.gameDirectory&&keyFor(item)!==owner.key)return false;
      const appId=String(item.nativeSteamAppId||item.steamStoreAppId||item.storefrontAppId||item.appId||'');
      return !owner.appId||!appId||appId===owner.appId;
    };
    const refreshed=Array.isArray(result?.steamPlan?.items)?result.steamPlan.items.find(belongs):null;
    if(!refreshed)return;
    // This reply owns native artwork only. Never replace a newer whole model,
    // media preference or unsaved editor fields with its older snapshot.
    const previews=isWorkspaceRecord(refreshed.artworkPreview)?structuredClone(refreshed.artworkPreview):{};
    const items=(snapshot.steamPlan?.items||[]).map(item=>belongs(item)?{...item,artworkPreview:previews}:item);
    snapshot={...snapshot,steamPlan:{...snapshot.steamPlan,items}};
    selectedActionGame.steam={...selectedActionGame.steam,artworkPreview:previews};
    if(editDraft?.original)editDraft.original.steam={...editDraft.original.steam,artworkPreview:previews};
    const inherited=artworkDraftFromGame(selectedActionGame);
    for(const type of ['cover','long','wallpaper'])if(!artworkDraft.dirty[type]&&!editDraft?.artworkChanged?.[type]){
      artworkDraft[type]=inherited[type];artworkPageBase[type]=inherited[type]?{...inherited[type]}:null;
      // Native cache files can be overwritten at an unchanged URL. A direct
      // refresh invalidates inherited image presentation, never a shared video.
      const shared=type==='wallpaper'&&(sharedWallpaperMode()==='dynamic'||selectedActionGame.gameMedia?.staticPreviewUrl&&(!inherited[type]?.asset||selectedActionGame.mediaOnly));
      if(inherited[type]?.state==='inherit'&&!shared){const target=document.getElementById('artwork-'+type+'-preview');if(target)target._editorArtworkProjection=null;}
    }
    renderArtworkDraft();
    if(libraryRenderAllowed())renderLibrary();else silentRenderPending=true;
  }).catch(error=>{if(current())showError(error,libraryNotice);})
    .finally(()=>{if(nativeArtworkRefreshOwner===owner)nativeArtworkRefreshOwner=null;});
}
function openEdit(game) {
  if (!game || game.nativeScanUnconfirmed === true) return;
  const dataRoot=normalizedUiPath(snapshot.dataRoot),rootChanged=typeof editDraft?.mediaDataRoot==='string'&&editDraft.mediaDataRoot!==dataRoot;
  cancelEditReturnFocus();
  if ($('#edit-modal').classList.contains('hidden') || rootChanged || keyFor(selectedActionGame || {}) !== keyFor(game) || normalizedUiPath(selectedActionGame?.primaryExecutable||'')!==normalizedUiPath(game.primaryExecutable||'')) {
    closeSharedWallpaperPlayback(false);
    closeEditLaunchMenu(false);
    editLaunchFeedback();
    cancelEditorBackgroundTasks();
    ++editPresentationEpoch;nativeArtworkRefreshOwner=null;editorArtworkRenderPending=false;sharedWallpaperPreviewChoice=null;
  }
    try {
    const returnDirectory = keyFor(game);
    if (returnDirectory) editReturnCardDirectory = returnDirectory;
    if (!editDraft || rootChanged || keyFor(editDraft.game)!==keyFor(game) || (!game.mediaOnly&&normalizedUiPath(editDraft.game?.primaryExecutable)!==normalizedUiPath(game.primaryExecutable))) {
      const task=currentRootCardTask(editorSaveTasks.get(keyFor(game))),retained=task?.draft;
      // Back releases presentation while the accepted task keeps its draft.
      // Recover only this card and its original/current executable intent.
      const executable=normalizedUiPath(game.primaryExecutable||'');
      const belongs=retained&&['running','failed'].includes(task.phase)&&keyFor(retained.game)===keyFor(game)&&executable&&
        [retained.game?.primaryExecutable,retained.original?.primaryExecutable].some(value=>normalizedUiPath(value||'')===executable);
      editDraft=belongs?retained:draftFor(game);
      // Shared wallpaper writes commit independently of this editor batch.
      // Keep known newer media while restoring only the unsaved editor fields.
      if(belongs)for(const entry of [game.gameMedia,snapshot.gameMedia?.entries?.[game.gameMedia?.key||retained.game.gameMedia?.key]]){
        const current=retained.game.gameMedia;
        if(entry?.key&&(!current?.key||entry.key===current.key)&&Number(entry.bindingRevision||0)>Number(current?.bindingRevision||0)){
          retained.game.gameMedia=structuredClone(entry);
          if(!retained.original.gameMedia?.key||retained.original.gameMedia.key===entry.key)retained.original.gameMedia=structuredClone(entry);
        }
      }
    }
    selectedActionGame = editDraft.game;
    artworkDraft = artworkDraftFromGame(selectedActionGame);
    artworkPageBase = { cover: artworkDraft.cover ? { ...artworkDraft.cover } : null, long: artworkDraft.long ? { ...artworkDraft.long } : null, wallpaper: artworkDraft.wallpaper ? { ...artworkDraft.wallpaper } : null };
    steamIdClearPending = selectedActionGame.override?.idCleared === true;
    renderEditDraft(selectedActionGame);
    const override = selectedActionGame.override || {};
    $('#identity-name').value = editorIdentityName(selectedActionGame);
    $('#identity-steam-id').value = formalSteamAppId(selectedActionGame);
    const nativeSteam = isNativeSteamGame(selectedActionGame);
    configureControllerTextInput($('#identity-name'), !nativeEditorMissingPrimary(selectedActionGame));
    configureControllerTextInput($('#identity-steam-id'), !nativeSteam);
    $('#identity-steam-id').title = libraryText(nativeSteam ? '原生 Steam AppID 来自 appmanifest，不允许手动改写' : '手柄按 A 输入，按 B 返回导航');
    $('#identity-steam-id-clear').disabled = nativeSteam;
    if (nativeSteam) $('#artwork-search-hint').textContent = libraryText(`原生 Steam AppID ${formalSteamAppId(selectedActionGame)}；素材启动时读取缓存，进入手动编辑时刷新 Steam 本地素材`);
    const currentPath = selectedActionGame.primaryExecutable || '';
    const rawCandidates = nativeSteam ? [] : (selectedActionGame.candidates || []).filter(candidate => candidate.role !== 'mod-manager' && candidate.path);
    const candidates = !nativeSteam && currentPath && !rawCandidates.some(candidate => normalizedUiPath(candidate.path) === normalizedUiPath(currentPath)) ? [{ path: currentPath, relativePath: currentPath, current: true }, ...rawCandidates] : rawCandidates;
    const block = $('#edit-primary-block'); const select = $('#edit-primary-select');
    const nativePrimary = $('#edit-native-primary');
    $('#edit-primary-label').textContent = libraryText(nativeSteam ? '主程序' : '候选主程序');
    nativePrimary.classList.toggle('hidden', !nativeSteam);
    nativePrimary.textContent = nativeSteam ? currentPath.split(/[\\/]/).pop() || '未确认' : '';
    nativePrimary.title = nativeSteam ? currentPath : '';
    select.replaceChildren(); select.disabled = nativeSteam;
    block.classList.toggle('hidden', !nativeSteam && !candidates.length && !currentPath);
    for (const candidate of candidates.slice(0, 12)) { const option = document.createElement('option'); option.value = candidate.path; option.textContent = libraryText(`${candidate.current ? '当前确定 · ' : ''}${candidate.relativePath || candidate.path}`); option.selected = normalizedUiPath(candidate.path) === normalizedUiPath(currentPath); select.appendChild(option); }
    upgradeEditDropdowns();
    refreshWorkspaceDropdown(select);
    refreshWorkspaceDropdown($('#edit-bucket-select'));
    const primaryDropdown = workspaceDropdownForSelect(select);
    primaryDropdown?.wrapper.classList.toggle('hidden', nativeSteam || !candidates.length);
    renderEditorOperationState();
    $('#identity-steam-id').disabled=Boolean(game.mediaOnly)||nativeSteam;$('#identity-steam-id-clear').disabled=Boolean(game.mediaOnly)||nativeSteam;
    $('#edit-modal').classList.remove('hidden');const focusEpoch=editPresentationEpoch;
    requestAnimationFrame(()=>{
      const modal=$('#edit-modal');
      if(focusEpoch===editPresentationEpoch&&libraryRenderAllowed()&&activeWorkspaceModal()===modal&&!openWorkspaceDropdownState&&!visibleFocusables(modal).includes(document.activeElement))focusEditModal();
    });
    void prepareSharedWallpaperPreview(selectedActionGame);
    if(!selectedActionGame.mediaOnly&&!nativeEditorMissingPrimary(selectedActionGame))startArtworkPrefetch(selectedActionGame);
    if (nativeSteam) refreshNativeArtworkForEdit(selectedActionGame);
  } catch (error) {
    reportUiError('open-edit', error, { executable: game.primaryExecutable || '', gameDirectory: game.gameDirectory || '' });
    $('#edit-modal')?.classList.add('hidden');
    showNotice('编辑页面加载失败，已记录诊断信息；请重新打开。', true, libraryNotice);
  }
}
function candidateYear(candidate) { const raw = candidate?.year || candidate?.releaseYear || candidate?.releaseDate || candidate?.release_date || ''; const match = String(raw).match(/(19|20)\d{2}/); return match ? Number(match[0]) : 0; }
function searchCandidatesFor(game) { const list = candidateDataFor(game).filter(candidate => candidate && candidate.name).map(candidate => ({ ...candidate, year: candidateYear(candidate) })); const currentName = gameDisplayName(game); if (currentName && !list.some(candidate => String(candidate.name).toLocaleLowerCase() === String(currentName).toLocaleLowerCase())) list.push({ name: currentName, steamAppId: formalSteamAppId(game) || null, preview: game.steam?.artworkPreview?.tall?.url || null, provider: '当前识别', score: 1, year: candidateYear(game.steam?.releaseDate) }); return list.sort((left, right) => (right.year - left.year) || (Number(right.score || 0) - Number(left.score || 0)) || String(left.name).localeCompare(String(right.name), 'zh-Hans')); }
const identitySearchChoices=new WeakMap();
function renderSearchCandidates(game, candidatesOverride = null, queryOverride = null, power) {
  const list = $('#identity-search-list');
  const incoming = (candidatesOverride || searchCandidatesFor(game)).slice();
  const manual = identitySearchManualCandidate;
  if (manual && !incoming.some(candidate => String(candidate?.steamAppId || '') === String(manual.steamAppId || '') &&
      String(candidate?.name || '').toLocaleLowerCase() === String(manual.name || '').toLocaleLowerCase())) {
    incoming.unshift(manual);
  }
  const candidates = incoming.sort((left, right) => {
    const leftPriority = left.manualSelection ? 2 : (left.provider === 'steam' ? 1 : 0);
    const rightPriority = right.manualSelection ? 2 : (right.provider === 'steam' ? 1 : 0);
    return rightPriority - leftPriority || (Number(right.year || 0) - Number(left.year || 0)) ||
      (Number(right.score || 0) - Number(left.score || 0));
  });
  if(openWorkspaceDropdownState&&list.contains(openWorkspaceDropdownState.select))closeWorkspaceDropdown(false);
  list.replaceChildren(); stopIdentitySearchLoading();
  const query = String(queryOverride ?? game?._searchQuery ?? artworkSearchQuery(game) ?? '').trim();
  $('#identity-search-query').textContent = query;
  $('#identity-search-summary').textContent = libraryText(`名称：${query || '（未填写）'} · ${candidates.length} 个候选 · 请选择名称和 ID`);
  if (!candidates.length) { list.innerHTML = libraryControls('<div class="identity-search-empty">暂无候选名称，请修改名称后再次自动识别。</div>'); return; }
  const select = document.createElement('select');
  select.id = 'identity-search-select'; select.className = 'identity-search-select';
  select.setAttribute('aria-label', libraryText('选择游戏名称和 ID'));
  for (const candidate of candidates) {
    const option = document.createElement('option'); option.value = String(candidates.indexOf(candidate));
    const idText = candidate.steamAppId ? `Steam AppID ${candidate.steamAppId}` :
      (candidate.igdbId ? `IGDB ID ${candidate.igdbId}（仅辅助，不能确认 SteamID）` : '无直接 ID');
    const sourceText = candidate.manualSelection ? '当前输入' : (candidate.provider || '候选');
    const year = candidateYear(candidate);
    const yearText = year ? `${year} · ` : '';
    option.textContent = `${yearText}${candidate.name} · ${idText} · ${sourceText}`;
    select.appendChild(option);
  }
  const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'button secondary';
  confirm.id = 'identity-search-confirm';
  confirm.textContent = libraryText('选择名称和 ID');
  list.append(select, confirm); upgradeWorkspaceSelect(select);
  identitySearchChoices.set(confirm,{owner:identitySearchOwner,select,candidates,power});
  confirm.addEventListener('click',event=>{
    const feedback=workspaceTouchFeedback(event,confirm);
    if(selectIdentitySearchCandidate(confirm,feedback)===true&&feedback)libraryInteractionMessage('librarySelectionFeedback');
  });
  requestIdentitySearchFocus(workspaceDropdownTriggerForSelect(select));
}
function identityDraftSelectionState(game){
  const {name,steamId,igdbId,idCleared}=game.override||{};
  return [draftName(),draftSteamId(),String(name??'').trim(),String(steamId??''),String(igdbId??''),idCleared===true,steamIdClearPending];
}
function identityDraftSelectionChanged(game,before){
  return identityDraftSelectionState(game).some((value,index)=>value!==before[index]);
}
function inlineIdentityDraftCurrent(control){
  const modal=$('#edit-modal');
  return editDraft?.game&&selectedActionGame===editDraft.game&&
    editDraft.mediaDataRoot===normalizedUiPath(snapshot.dataRoot)&&libraryRenderAllowed()&&
    activeWorkspaceModal()===modal&&modal.contains(control)&&workspaceInputTarget(control);
}
function selectInlineIdentityName(select){
  const row=select.selectedIndex>0?select._nameRows?.[select.selectedIndex-1]:null;
  const id=String(row?.steamAppId||'');
  if(typeof row?.name!=='string'||!row.name.trim()||(id&&!validSteamAppIdInput(id))||
     !inlineIdentityDraftCurrent(workspaceDropdownTriggerForSelect(select)))return false;
  const game=editDraft.game,before=identityDraftSelectionState(game);
  $('#identity-name').value=row.name;
  if(id&&!isNativeSteamGame(game)&&!game.mediaOnly){
    $('#identity-steam-id').value=id;
    ++editDraft.steamIdEdits;
    steamIdClearPending=false;
  }
  syncIdentityDraft('name');
  renderEditDraft(game);
  focusWorkspaceElement($('#identity-name'),false);
  return identityDraftSelectionChanged(game,before);
}
function clearIdentityDraftSteamId(button){
  if(!inlineIdentityDraftCurrent(button)||workspaceDropdownCurrent(openWorkspaceDropdownState))return false;
  const game=editDraft.game;
  const target=editDraft.primaryDirty&&editDraft.primaryBaselines[normalizedUiPath(game.primaryExecutable)]?.identity;
  const explicitTargetClear=Boolean(target&&!editDraft.steamIdEdits&&(!target.idCleared||target.steamId||target.igdbId));
  if(!game.primaryExecutable||isNativeSteamGame(game)||game.mediaOnly||
     (!draftSteamId()&&game.override?.idCleared===true&&!explicitTargetClear))return false;
  const before=identityDraftSelectionState(game);
  steamIdClearPending=true;
  $('#identity-steam-id').value='';
  syncIdentityDraft('steamId');
  const changed=explicitTargetClear||identityDraftSelectionChanged(game,before);
  if(changed){
    renderEditDraft(game);
    showNotice('Steam AppID 已清空并暂存；点击“保存内容”才会写入配置。', false, libraryNotice);
  }
  return changed;
}
function selectIdentitySearchCandidate(button,feedback=false){
  const choice=identitySearchChoices.get(button),modal=$('#identity-search-modal');
  const current=()=>choice&&identitySearchOwnerCurrent(choice.owner)&&libraryRenderAllowed()&&!artworkSearchFrozen&&activeWorkspaceModal()===modal&&
     workspaceInputTarget(button)&&modal.contains(choice.select)&&!workspaceDropdownCurrent(openWorkspaceDropdownState);
  if(!current())return false;
  const candidate=choice.candidates[choice.select.selectedIndex];
  if(typeof candidate?.name!=='string'||!candidate.name.trim()||
     candidate.steamAppId&&!validSteamAppIdInput(String(candidate.steamAppId)))return false;
  const apply=()=>{
    const draft=editDraft,before=identityDraftSelectionState(draft.game);
    identifyCandidate(candidate);
    if(editDraft!==draft||activeWorkspaceModal()!==$('#edit-modal'))return false;
    focusWorkspaceElement($('#edit-search-game'),false);
    return identityDraftSelectionChanged(draft.game,before);
  };
  if(candidate===identitySearchManualCandidate)return apply();
  if(choice.selecting)return false;
  const epoch=artworkSearchViewEpoch;
  choice.selecting=true;
  return checkIdentitySearchPower(choice.power).then(()=>{
    if(!current()||epoch!==artworkSearchViewEpoch||choice.candidates[choice.select.selectedIndex]!==candidate)return false;
    const changed=apply();
    if(changed&&feedback)libraryInteractionMessage('librarySelectionFeedback',{},choice.power);
    return changed;
  },()=>{
    if(current()&&epoch===artworkSearchViewEpoch)showNotice('搜索结果已失效，请重新搜索。',false,libraryNotice);
    return false;
  }).finally(()=>{choice.selecting=false;});
}
function identifyCandidate(candidate) {
  if (!selectedActionGame || !candidate?.name) return;
  const game = selectedActionGame, fixedId=isNativeSteamGame(game)||game.mediaOnly;
  const auxiliaryId=candidate.igdbId&&!candidate.steamAppId;
  retireIdentitySearch();
  identitySearchManualCandidate = null;
  searchReturnToEdit = false;
  game.override = { ...(game.override || {}) };
  game.override.name = candidate.name;
  ++editDraft.nameEdits;
  if (!fixedId&&candidate.steamAppId) {
    ++editDraft.steamIdEdits;
    game.override.steamId = Number(candidate.steamAppId);
    delete game.override.igdbId; delete game.override.idCleared; steamIdClearPending = false;
  } else if (!fixedId&&auxiliaryId) delete game.override.igdbId;
  editDraft.identityDirty = true;
  selectedActionGame = game;
  $('#identity-name').value = candidate.name;
  $('#identity-steam-id').value = fixedId||auxiliaryId ? formalSteamAppId(game) : String(candidate.steamAppId||'');
  renderEditDraft(game);
  renderArtworkDraft();
  $('#edit-modal').classList.remove('hidden');
  showNotice(fixedId?'名称已暂存，原游戏 ID 不变。':auxiliaryId?
    'IGDB ID 仅作辅助候选，未确认 SteamID；名称已暂存，请选择 Steam AppID 后保存。':
    '名称和 ID 已暂存，请点击“保存内容”后写入配置。', false, libraryNotice);
}
function identityEventMatches(message) {
  const owner=identitySearchOwner;
  if(!identitySearchOwnerCurrent(owner)||owner.terminal||normalizedUiPath(message?.executable)!==owner.executable||String(message?.query||'').trim()!==owner.query||typeof message?.jobId!=='string'||!message.jobId)return false;
  if(!owner.acknowledged){
    // The native generation is monotonic for this EXE. Retain one newest
    // terminal event until the request receipt binds its exact job ID.
    if(message.event!=='identity-search-started'&&(!owner.earlyTerminal||Number(message.generation||0)>=Number(owner.earlyTerminal.generation||0)))owner.earlyTerminal=message;
    return false;
  }
  return message.jobId===owner.jobId&&(!message.generation||!owner.generation||Number(message.generation)===owner.generation);
}
function manualIdentifyEventMatches(message) {
  const executable = normalizedUiPath(message?.executable || '');
  const generation = Number(message?.generation || 0);
  if (!executable || !generation) return true;
  const current = manualIdentifyGenerations.get(executable);
  if (current && generation < current) return false;
  manualIdentifyGenerations.set(executable, generation);
  return true;
}
async function searchGame() {
  if (!selectedActionGame?.primaryExecutable) return showNotice('当前项目还没有可验证的主程序。', true, libraryNotice);
  const game=selectedActionGame,steamId=$('#identity-steam-id').value.trim(),name=$('#identity-name').value.trim()||artworkSearchQuery(game);
  if(steamId&&!validSteamAppIdInput(steamId))return showNotice('Steam AppID 必须是 1 到 2147483647 的整数。',true,libraryNotice);
  if(editDraft?.game!==game)return;
  const owner={token:++identitySearchToken,epoch:silentRefreshEpoch,editEpoch:editPresentationEpoch,draft:editDraft,
    dataRoot:normalizedUiPath(snapshot.dataRoot),key:keyFor(game),executable:normalizedUiPath(game.primaryExecutable),query:name,
    acknowledged:false,jobId:'',generation:0,terminal:false,presentation:null,earlyTerminal:null,focusTarget:null};
  identitySearchOwner=owner;identitySearchInFlight=true;identitySearchCancelled=false;searchReturnToEdit=true;identitySearchExecutable=game.primaryExecutable;identitySearchQuery=name;
  identitySearchManualCandidate=steamId?{name,steamAppId:Number(steamId),provider:'当前输入',manualSelection:true,score:1,year:0}:null;
  $('#identity-search-query').textContent=name;$('#identity-search-summary').textContent=`名称：${name} · 正在后台搜索候选，不会阻塞编辑页面`;
  $('#identity-search-list').replaceChildren();$('#identity-search-modal').classList.remove('hidden');startIdentitySearchLoading();requestIdentitySearchFocus($('#identity-search-cancel'),owner);
  try{
    const result=await invoke('searchIdentity',{executable:game.primaryExecutable,query:name},8000);
    if(!identitySearchOwnerCurrent(owner))return;
    owner.acknowledged=true;owner.jobId=typeof result?.jobId==='string'?result.jobId:'';owner.generation=Number(result?.generation||0);owner.power=result?.identitySearchPower;
    if(result?.pending&&!owner.jobId)throw new Error('搜索任务未返回有效回执，请重新搜索。');
    identitySearchJobId=owner.jobId;
    if(result?.pending)owner.deadline=window.setTimeout(()=>{
      if(!identitySearchOwnerCurrent(owner)||owner.terminal)return;
      finishIdentitySearch(owner,{kind:'failed',error:new Error('搜索候选等待超时，请重新搜索。')});invoke('cancelIdentitySearch',{executable:owner.executable}).catch(()=>{});
    },95000);
    const early=owner.earlyTerminal;owner.earlyTerminal=null;
    if(early&&early.jobId===owner.jobId&&(!early.generation||!owner.generation||Number(early.generation)===owner.generation)){consumeIdentitySearchEvent(early);return;}
    const candidates=Array.isArray(result?.candidates)?result.candidates:[];
    if(!result?.pending){finishIdentitySearch(owner,{kind:'candidates',candidates,power:owner.power});return;}
    if(candidates.length||identitySearchManualCandidate){owner.presentation={kind:'candidates',candidates,power:owner.power,notice:result.cached?'已显示缓存候选，网络结果会继续更新。':'自动识别已在后台搜索，请选择名称和 ID。'};presentIdentitySearch(owner);}
  }catch(error){
    if(!identitySearchOwnerCurrent(owner)||owner.terminal)return;
    const text=error?.message||String(error);finishIdentitySearch(owner,{kind:'failed',cancelled:text.includes('TASK_CANCELLED')||text.includes('ERROR_CANCELLED'),error});
    if(!owner.jobId)invoke('cancelIdentitySearch',{executable:owner.executable}).catch(()=>{});
  }
}
function artworkOverride(game) {
  const direct = game?.override && typeof game.override === "object" ? game.override : {};
  const legacy = direct.artwork && typeof direct.artwork === "object" ? direct.artwork : {};
  return { ...legacy, ...direct };
}
function artworkLabel(type) { return type === 'cover' ? '封面' : type === 'long' ? '横版封面' : '壁纸'; }
function artworkSearchTypeForSlot(type) { return type; }
function artworkPlanPreview(game, type) {
  return game?.steam?.artworkPreview?.[type === 'cover' ? 'tall' : type === 'long' ? 'long' : 'hero'];
}
function recoveredManualArtwork(preview, saved) {
  const choice = preview?.manualRecovery;
  if (preview?.provider !== 'manual-override' || !choice?.file || !choice?.portableFile || !saved ||
      choice.file !== saved.file || choice.portableFile !== saved.portableFile || choice.updatedAt !== saved.updatedAt) return null;
  return artworkPreviewUrl(preview) ? preview : null;
}
function artworkEntry(game, type) {
  const override = artworkOverride(game);
  const protection = override.artworkProtection && typeof override.artworkProtection === "object" ? override.artworkProtection : {};
  if (protection[type] === "deleted") return null;
  const entry = override[type];
  const preview = artworkPlanPreview(game, type);
  const recovered = recoveredManualArtwork(preview, entry);
  if (recovered) return { ...recovered, source: "manual", priority: "manual" };
  if (entry?.available !== false && artworkPreviewUrl(entry)) return { ...entry, source: "manual", priority: "manual" };
  if (preview?.manualRecovery) return null;
  return preview ? { ...preview, source: preview.source === "manual" ? "manual" : "automatic", priority: preview.source === "manual" ? "manual" : "automatic" } : null;
}
function artworkPreviewUrl(entry) {
  if (!entry) return '';
  const cacheBust = value => {
    const updated = entry.previewRevision || Number(entry.updatedAt || entry.updated_at || 0);
    if (!updated || !/^https?:\/\//i.test(value)) return value;
    return `${value}${value.includes('?') ? '&' : '?'}v=${encodeURIComponent(String(updated))}`;
  };
  if (entry.available === false) return '';
  const raw = String(entry.portableFile || entry.path || entry.file || '').trim();
  const root = normalizedUiPath(snapshot.dataRoot || '');
  const normalized = normalizedUiPath(raw);
  if (root && (normalized === root || normalized.startsWith(root + '\\'))) {
    const relative = normalized.slice(root.length).replace(/^\\+/, '');
    const mapped = `https://steam-library-data.localhost/${relative.split('\\').map(part => encodeURIComponent(part)).join('/')}`;
    return cacheBust(mapped);
  }
  if (entry.url) return cacheBust(String(entry.url));
  return /^https?:\/\//i.test(raw) ? raw : '';
}
function artworkDropMarkup(entry, label) { const previewUrl = artworkPreviewUrl(entry); if (previewUrl) return `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(label)}" loading="lazy">`; const raw = entry?.path || entry?.file || entry?.portableFile; if (raw) return `<span class="artwork-path">${escapeHtml(raw)}</span>`; return `<span class="artwork-empty">${escapeHtml(libraryText('暂无'+label))}</span>`; }
function artworkSlotIsSteamPreview(type) {
  const slot = artworkDraft[type];
  if (!selectedActionGame || slot?.state !== 'inherit') return false;
  const entry = slot.asset || {};
  const raw = String(entry.url || entry.file || entry.path || entry.portableFile || '');
  return artworkCandidateIsSteam({ provider: entry.provider, url: raw }) || Boolean(formalSteamAppId(selectedActionGame));
}
async function downloadIgdbArtworkFallback(target, label, type) {
  const game=selectedActionGame,slot=artworkDraft[type],epoch=editPresentationEpoch,key=keyFor(selectedActionGame),executable=normalizedUiPath(selectedActionGame.primaryExecutable||''),context=captureSteamActionContext(),requestType=artworkSearchTypeForSlot(type),searchKey=artworkSearchCacheKey(selectedActionGame,requestType);
  const token = ++artworkTaskToken;target._artworkFallbackToken=token;
  const ownerCurrent=()=>steamActionContextCurrent(context)&&epoch===editPresentationEpoch&&selectedActionGame&&keyFor(selectedActionGame)===key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===executable;
  const current=()=>token===artworkTaskToken&&ownerCurrent()&&selectedActionGame===game&&artworkDraft[type]===slot&&searchKey===artworkSearchCacheKey(selectedActionGame,requestType);
  artworkTaskInFlight = true;
  try {
    const result = await ensureArtworkSearch(game, requestType, { automatic: true });
    if(!current())return;
    const candidates = Array.isArray(result?.candidates) ? result.candidates : [];
    const fallback = candidates.find(candidate => String(candidate?.provider || '').toLocaleLowerCase() === 'playnite-igdb' && candidate?.url) ||
      candidates.find(candidate => String(candidate?.provider || '').toLocaleLowerCase() === 'baidu-image' && candidate?.url);
    if (!fallback) throw new Error('没有可用的 IGDB 备用图片');
    downloadingCandidateUrl = fallback.url;
    const target=requestType==='wallpaper'?null:nativeCoverTarget(game);
    const downloaded = await invokeArtworkSearchBound(result.artworkSearchPower,'downloadArtworkCandidate', { ...(target||{executable:game.primaryExecutable}), type:requestType, url:fallback.url }, ARTWORK_SEARCH_TIMEOUT_MS);
    if(!current())return;
    if(typeof downloaded?.path!=='string'||!downloaded.path.trim())throw new Error('图片下载没有返回有效文件，请重新搜索或指定图片。');
    artworkDraft[type] = { state: 'set', asset: {
      path: downloaded.path, file: downloaded.path, width: downloaded.width, height: downloaded.height,
      provider: fallback.provider || 'playnite-igdb', source: 'automatic-fallback'
    }};
    markArtworkDraftDirty(type);
    renderArtworkDraft();
    showNotice(`${label}的 Steam 图片预览失败，已自动切换为 ${fallback.provider === 'playnite-igdb' ? 'IGDB' : '备用'} 图片；点击“保存内容”应用。`, false, libraryNotice);
  } catch (error) {
    if(current()){
      slot.previewError=label+'加载失败，可重新搜索或指定图片';renderArtworkDraft();
      if (!String(error?.message || error).includes('CANCELLED')) showNotice(`${label}的 Steam 图片不可用，IGDB 备用图片也未获取成功。`, true, libraryNotice);
    }
  } finally {
    if(token===artworkTaskToken){
      artworkTaskInFlight=false;downloadingCandidateUrl='';
      if(target._artworkFallbackToken===token){
        target._artworkFallbackToken=null;target._editorArtworkProjection=null;
      }
      if(ownerCurrent())renderArtworkDraft();
    }
  }
}
function bindArtworkImageFallback(target, label, type) {
  const image=target.querySelector('img');if(!image)return;
  const epoch=editPresentationEpoch,key=keyFor(selectedActionGame||{}),executable=normalizedUiPath(selectedActionGame?.primaryExecutable||''),context=captureSteamActionContext();
  const fail=()=>{
    if(!steamActionContextCurrent(context)||epoch!==editPresentationEpoch||!selectedActionGame||keyFor(selectedActionGame)!==key||normalizedUiPath(selectedActionGame.primaryExecutable||'')!==executable||!image.isConnected||target.querySelector('img')!==image)return;
    if(artworkTaskInFlight||!libraryRenderAllowed()||!$('#artwork-search-modal').classList.contains('hidden')){target._deferredArtworkError=fail;editorArtworkRenderPending=true;return;}
    target._deferredArtworkError=null;
    if(artworkSlotIsSteamPreview(type)){
      target.innerHTML=`<span class="artwork-empty">${escapeHtml(label)}预览失败，正在切换 IGDB</span>`;
      void downloadIgdbArtworkFallback(target,label,type);
    }else{
      artworkDraft[type].previewError=label+'加载失败，可重新指定';renderArtworkDraft();
    }
  };
  image.addEventListener('error',fail,{once:true});
}
function editorArtworkProjection(kind,value){
  return JSON.stringify([editPresentationEpoch,keyFor(selectedActionGame||{}),normalizedUiPath(selectedActionGame?.primaryExecutable||''),kind,value]);
}
function replaceEditorArtworkMarkup(target,kind,markup,type){
  const projection=editorArtworkProjection(kind,markup);
  if(target._artworkFallbackToken!=null&&target._artworkFallbackToken!==artworkTaskToken)target._editorArtworkProjection=null;
  if(target._editorArtworkProjection!==projection){
    const video=target.querySelector('video');if(video){video.pause();video.removeAttribute('src');video.load();}
    target._editorArtworkProjection=projection;target._deferredArtworkError=null;target._artworkFallbackToken=null;
    target.innerHTML=markup;
    if(type&&artworkDraft[type]?.state!=='deleted')bindArtworkImageFallback(target,artworkLabel(type),type);
  }
  const deferred=target._deferredArtworkError;
  if(deferred&&libraryRenderAllowed()){target._deferredArtworkError=null;deferred();}
}
function artworkSlotMarkup(slot, type) {
  const label = artworkLabel(type);
  if (slot?.state === "deleted") return `<span class="artwork-empty artwork-deleted">${label}已删除，保存后不自动补回</span>`;
  if(slot?.previewError)return `<span class="artwork-empty">${escapeHtml(slot.previewError)}</span>`;
  return artworkDropMarkup(slot?.previewAsset || slot?.asset || null, label);
}
function editorArtworkActionAvailable(type, wallpaperMode = sharedWallpaperMode()) {
  return !nativeEditorMissingPrimary(selectedActionGame) || type === 'wallpaper' && wallpaperMode === 'dynamic' ||
    (type==='cover'||type==='long')&&Boolean(nativeCoverTarget(selectedActionGame));
}
function setEditorArtworkAccess(target, type, allowed) {
  if (allowed && target.getAttribute('role') !== 'button') {
    target.setAttribute('role', 'button');
    target.tabIndex = 0;
  } else if (!allowed && target.hasAttribute('role')) {
    target.removeAttribute('role');
    target.removeAttribute('tabindex');
  }
  const label = artworkLabel(type) + (allowed ? '操作，按 A 打开' : '预览');
  if (target.getAttribute('aria-label') !== label) target.setAttribute('aria-label', libraryText(label));
}
function renderArtworkDraft() {
  if(!selectedActionGame)return;
  if(!libraryRenderAllowed()){editorArtworkRenderPending=true;return;}
  editorArtworkRenderPending=false;
  for(const type of ['cover','long','wallpaper']){
    const target=$(`#artwork-${type}-preview`);
    if(!target){reportUiError('artwork-preview-missing',new Error(`缺少素材预览节点：${type}`));continue;}
    if(target.dataset.artworkType!==type)target.dataset.artworkType=type;
    if(target.dataset.editRow!==`artwork-${type}`)target.dataset.editRow=`artwork-${type}`;
    if(type!=='wallpaper'){
      setEditorArtworkAccess(target,type,editorArtworkActionAvailable(type));
      replaceEditorArtworkMarkup(target,'slot:'+type,artworkSlotMarkup(artworkDraft[type],type),type);
    }
  }
  renderSharedWallpaperPreview();
  if(nativeCoverTarget(selectedActionGame))renderEditorOperationState();
}
function resumeEditorArtworkPresentation(){
  if(editorArtworkRenderPending&&selectedActionGame&&!$('#edit-modal').classList.contains('hidden')&&libraryRenderAllowed())presentSharedWallpaperEditor();
  syncSharedWallpaperPreviewActivity();
}
function openArtworkActionMenu(type) {
  if (!selectedActionGame || !editorArtworkActionAvailable(type)) return false;
  artworkActionType = ['cover', 'long', 'wallpaper'].includes(type) ? type : 'cover';
  const label = artworkLabel(artworkActionType);
  $('#artwork-action-title').textContent = libraryText(label);
  $('#artwork-action-detail').textContent = libraryText(`${label}：方向键移动，按 A 确认，按 B 关闭。`);
  $('#artwork-action-modal').classList.remove('hidden');
  // The host only polls the controller while this window is foreground. A
  // mouse click can leave focus in a WebView child or another transient
  // surface, so explicitly reactivate the workspace before accepting A/B.
  invoke('activateWorkspace').catch(() => {});
  requestAnimationFrame(() => focusArtworkActionControl(0));
  return true;
}
function closeArtworkActionMenu(restoreFocus = true) {
  const modal = $('#artwork-action-modal');
  if (!modal || modal.classList.contains('hidden')) return false;
  modal.classList.add('hidden');
  if (restoreFocus) $(`#artwork-${artworkActionType}-preview`)?.focus({ preventScroll: true });
  return true;
}
function artworkActionForCurrentType(action) {
  const type = artworkActionType;
  closeArtworkActionMenu(type!=='wallpaper');
  if (!selectedActionGame || !editorArtworkActionAvailable(type)) return false;
  if(type==='wallpaper'&&(sharedWallpaperMode()==='dynamic'||selectedActionGame?.mediaOnly))return actOnSharedWallpaper(action);
  if (action === 'search') return searchArtwork(type);
  if (action === 'replace') return promptArtworkPath(type);
  if (action === 'delete') return clearArtwork(type);
  return false;
}
function artworkSearchQuery(game) { return gameDisplayName(game) || String(game.primaryExecutable || '').split(/[\\/]/).pop().replace(/\.exe$/i, ''); }
function formalSteamAppId(game) { if(game?.mediaOnly)return String(game.gameMedia?.appId||''); if (isNativeSteamGame(game)) { const native = game?.steam?.nativeSteamAppId || game?.nativeSteamAppId || game?.steam?.steamStoreAppId || ''; const nativeText = String(native ?? '').trim(); return /^[1-9]\d*$/.test(nativeText) ? nativeText : ''; } if (game?.override?.idCleared === true) return ''; const value = game.override?.steamId || game.steam?.steamStoreAppId || game.steam?.storefrontAppId || game.steam?.appId || game.steam?.canonicalAppId || game.steam?.localAppId || game.steam?.requestedAppId || ''; const text = String(value ?? '').trim(); return /^[1-9]\d*$/.test(text) ? text : ''; }
function artworkSearchSteamId(game) { return formalSteamAppId(game); }
function artworkSearchCacheKey(game, type) {
  const executable = normalizedUiPath(game?.primaryExecutable || '');
  const query = artworkSearchQuery(game).trim();
  const steamAppId = artworkSearchSteamId(game);
  return `${executable}\u001f${type}\u001f${query}\u001f${steamAppId}`;
}
function artworkSearchRequest(game, type) {
  return {
    executable: game?.primaryExecutable || '',
    query: artworkSearchQuery(game),
    type,
    steamAppId: artworkSearchSteamId(game)
  };
}
function artworkPrefetchEntryFresh(entry) {
  if (!entry) return false;
  if (entry.pending) return true;
  const completedAt = Number(entry.completedAt || 0);
  return Boolean(entry.result) && completedAt > 0 && Date.now() - completedAt <= ARTWORK_PREFETCH_TTL_MS;
}
function artworkPreviewWarmupCurrent(key,result){
  return libraryRenderAllowed()&&selectedActionGame&&!$('#edit-modal').classList.contains('hidden')&&artworkPrefetchCache.get(key)?.result===result&&['cover','long','wallpaper'].some(slot=>artworkSearchCacheKey(selectedActionGame,artworkSearchTypeForSlot(slot))===key);
}
let artworkSearchViewEpoch=0, artworkSearchFrozen=false;
function invokeArtworkSearchBound(power,command,args={},timeout=3000){
  if(typeof power!=='string'||!power||(workspaceActionPower&&workspaceActionPower!==power))return Promise.reject(new Error('media-power-superseded'));
  return invokeWithActionPower(power,command,args,timeout);
}
async function checkArtworkSearchPower(result){
  const power=result?.artworkSearchPower;
  const receipt=await invokeArtworkSearchBound(power,'checkArtworkSearchPower');
  if(receipt?.artworkSearchPower!==power)throw new Error('media-power-superseded');
}
async function readArtworkVideoSelectionState(result,key,current){
  if(!current())return null;
  const state=await invokeArtworkSearchBound(result.artworkSearchPower,'mediaState',{key,entryOnly:true});
  if(!current())return null;
  // The read can finish after Native has retired its power publication.
  await checkArtworkSearchPower(result);
  return current()?state:null;
}
function cancelArtworkPreviewWarmups(){
  for(const task of artworkPreviewWarmups.values()){
    if(task.idle&&typeof window.cancelIdleCallback==='function')window.cancelIdleCallback(task.handle);else clearTimeout(task.handle);
  }
  artworkPreviewWarmups.clear();
}
function warmArtworkPreviewCache(result,key){
  const entry=artworkPrefetchCache.get(key);
  if(!entry||entry.warmed||artworkPreviewWarmups.has(key)||!artworkPreviewWarmupCurrent(key,result))return;
  const candidates=Array.isArray(result?.candidates)?result.candidates:[],urls=[...new Set(candidates.slice(0,ARTWORK_PREFETCH_MAX_PRELOADS).map(candidate=>candidate?.previewUrl||candidate?.url).filter(url=>typeof url==='string'&&/^https?:/i.test(url)))];
  if(!urls.length){entry.warmed=true;return;}
  const task={handle:0,idle:typeof window.requestIdleCallback==='function'};
  const preload=async()=>{
    const current=()=>!artworkSearchFrozen&&artworkPreviewWarmups.get(key)===task&&artworkPreviewWarmupCurrent(key,result)&&artworkPrefetchCache.get(key)===entry;
    const epoch=artworkSearchViewEpoch;
    try{
      if(!current())return;
      await checkArtworkSearchPower(result);
      if(!current()||epoch!==artworkSearchViewEpoch)return;
      entry.warmed=true;for(const url of urls){const image=new Image();image.decoding='async';image.loading='eager';image.src=url;}
    }catch(error){
      if(current()&&String(error?.message||error)==='media-power-superseded')discardArtworkPrefetchEntry(key);
    }finally{if(artworkPreviewWarmups.get(key)===task)artworkPreviewWarmups.delete(key);}
  };
  artworkPreviewWarmups.set(key,task);
  task.handle=task.idle?window.requestIdleCallback(preload,{timeout:1200}):window.setTimeout(preload,0);
}
function resumeArtworkPreviewWarmups(){
  if(!selectedActionGame||$('#edit-modal').classList.contains('hidden'))return;
  for(const slot of ['cover','long','wallpaper']){const key=artworkSearchCacheKey(selectedActionGame,artworkSearchTypeForSlot(slot)),entry=artworkPrefetchCache.get(key);if(artworkPrefetchEntryFresh(entry)&&entry.result)warmArtworkPreviewCache(entry.result,key);}
}
function discardArtworkPrefetchEntry(key) {
  const task = artworkPreviewWarmups.get(key);
  if (task) {
    if (task.idle && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(task.handle);
    else clearTimeout(task.handle);
    artworkPreviewWarmups.delete(key);
  }
  artworkPrefetchCache.delete(key);
}
function touchArtworkPrefetchEntry(key, entry) {
  artworkPrefetchCache.delete(key);
  artworkPrefetchCache.set(key, entry);
}
function pruneArtworkPrefetchCache() {
  const now = Date.now();
  let settled = 0;
  for (const [key, entry] of artworkPrefetchCache) {
    if (entry.pending) continue;
    if (now - entry.completedAt > ARTWORK_PREFETCH_TTL_MS) discardArtworkPrefetchEntry(key);
    else settled++;
  }
  if (settled <= ARTWORK_PREFETCH_MAX_SETTLED) return;
  const protectedKeys = new Set(selectedActionGame && !$('#edit-modal')?.classList.contains('hidden')
    ? ['cover', 'long', 'wallpaper'].map(slot => artworkSearchCacheKey(selectedActionGame, artworkSearchTypeForSlot(slot))) : []);
  // Pending promises retain their waiters and same-key deduplication until settlement.
  for (const [key, entry] of artworkPrefetchCache) {
    if (settled <= ARTWORK_PREFETCH_MAX_SETTLED) break;
    if (entry.pending || protectedKeys.has(key)) continue;
    discardArtworkPrefetchEntry(key);
    settled--;
  }
}
function artworkPrefetchBackoffActive(entry) {
  return Boolean(entry?.error && Date.now() < entry.retryAt);
}
function artworkWorkerKey(request) {
  return `${normalizedUiPath(request.executable) || 'query:' + String(request.query || '')}|${request.type || 'cover'}`;
}
function retireArtworkSearchReads(request = null) {
  const workerKey = request ? artworkWorkerKey(request) : null;
  // Native jobs replace reads by EXE/type. Gallery cancellation leaves submitted console videos running.
  // Retire only read receipts; accepted downloads, saves and Steam commits keep their owners.
  for (const [key, entry] of artworkPrefetchCache) {
    if (entry.pending && (workerKey === null || entry.workerKey === workerKey)) discardArtworkPrefetchEntry(key);
  }
  for (const [id, item] of pending) {
    if (item.command !== 'searchArtwork' || (workerKey !== null && item.artworkWorkerKey !== workerKey)) continue;
    pending.delete(id);
    if (item.timer) clearTimeout(item.timer);
    item.reject(new Error('ERROR_CANCELLED: 素材任务已取消或被新请求替代'));
  }
}
function ensureArtworkSearch(game, type, { automatic = false } = {}) {
  pruneArtworkPrefetchCache();
  const key = artworkSearchCacheKey(game, type);
  const existing = artworkPrefetchCache.get(key);
  if (artworkPrefetchEntryFresh(existing)) {
    touchArtworkPrefetchEntry(key, existing);
    if (existing.result) warmArtworkPreviewCache(existing.result, key);
    return existing.pending || Promise.resolve(existing.result);
  }
  if (automatic && artworkPrefetchBackoffActive(existing)) return Promise.reject(new Error(existing.error));
  if (existing) discardArtworkPrefetchEntry(key);
  const searchRequest = artworkSearchRequest(game, type);
  retireArtworkSearchReads(searchRequest);
  const entry = { key, workerKey: artworkWorkerKey(searchRequest), startedAt: Date.now(), completedAt: 0, result: null, error: null, pending: null,
    failureCount: existing?.failureCount || 0, retryAt: 0 };
  // The native read worker has a 180s budget. Release a lost IPC receipt without replaying it.
  const request = invoke('searchArtwork', searchRequest, ARTWORK_SEARCH_TIMEOUT_MS);
  entry.pending = request.then(result => {
    if (artworkPrefetchCache.get(key) === entry) {
      entry.result = result;
      entry.completedAt = Date.now();
      entry.pending = null;
      entry.error = null;
      entry.failureCount = 0;
      touchArtworkPrefetchEntry(key, entry);
      pruneArtworkPrefetchCache();
      warmArtworkPreviewCache(result, key);
    }
    return result;
  }).catch(error => {
    if (artworkPrefetchCache.get(key) === entry) {
      entry.pending = null;
      entry.completedAt = Date.now();
      entry.error = String(error?.message || error || '素材搜索失败');
      const cancelled = /CANCELLED|取消/i.test(entry.error);
      entry.failureCount = cancelled ? 0 : Math.min(5, entry.failureCount + 1);
      entry.retryAt = cancelled ? 0 : entry.completedAt + Math.min(ARTWORK_PREFETCH_TTL_MS,
        ARTWORK_PREFETCH_RETRY_BASE_MS * 2 ** (entry.failureCount - 1));
      touchArtworkPrefetchEntry(key, entry);
      pruneArtworkPrefetchCache();
    }
    throw error;
  });
  artworkPrefetchCache.set(key, entry);
  return entry.pending;
}
function startArtworkPrefetch(game) {
  if (!game) return;
  pruneArtworkPrefetchCache();
  for (const slot of ['cover', 'long', 'wallpaper']) {
    const type = artworkSearchTypeForSlot(slot);
    const key = artworkSearchCacheKey(game, type);
    const cached = artworkPrefetchCache.get(key);
    if (artworkPrefetchEntryFresh(cached)) {
      touchArtworkPrefetchEntry(key, cached);
      if (cached.result) warmArtworkPreviewCache(cached.result, key);
      continue;
    }
    if (artworkPrefetchBackoffActive(cached)) continue;
    artworkPrefetchPendingCount++;
    ensureArtworkSearch(game, type, { automatic: true }).catch(() => {}).finally(() => {
      artworkPrefetchPendingCount = Math.max(0, artworkPrefetchPendingCount - 1);
    });
  }
}
function artworkDraftFromGame(game) {
  const override = artworkOverride(game);
  const protection = override.artworkProtection && typeof override.artworkProtection === "object" ? override.artworkProtection : {};
  const slotFor = type => {
    if (protection[type] === "deleted") return { state: "deleted", asset: null };
    const raw = override[type];
    if (raw) {
      const slot = { state: "set", asset: { ...raw, path: raw.file || raw.path || raw.portableFile || raw.url || "" } };
      const recovered = recoveredManualArtwork(artworkPlanPreview(game, type), raw);
      if (recovered) slot.previewAsset = recovered;
      return slot;
    }
    return { state: "inherit", asset: artworkEntry(game, type) };
  };
  return { cover: slotFor("cover"), long: slotFor("long"), wallpaper: slotFor("wallpaper"), dirty: { cover: false, long: false, wallpaper: false } };
}
function openArtworkEditor() { if (!selectedActionGame) return; const artworkId = artworkSearchSteamId(selectedActionGame); $('#artwork-search-hint').textContent = libraryText(artworkId ? `已确认 Steam AppID ${artworkId}` : `搜索词：${artworkSearchQuery(selectedActionGame)}（优先产品名称，其次 EXE）`); renderArtworkDraft(); $('#artwork-status').classList.add('hidden'); $('#edit-modal').classList.remove('hidden'); startArtworkPrefetch(selectedActionGame); }
async function promptArtworkPath(type) {
  if (!selectedActionGame || !editDraft || !['cover','long','wallpaper'].includes(type) || $('#edit-modal').classList.contains('hidden')) return false;
  const owner={context:captureSteamActionContext(),epoch:editPresentationEpoch,key:keyFor(selectedActionGame),executable:normalizedUiPath(selectedActionGame.primaryExecutable||'')};
  artworkPathRequests.set(type,owner);
  const current=()=>artworkPathRequests.get(type)===owner&&steamActionContextCurrent(owner.context)&&owner.epoch===editPresentationEpoch&&editDraft?.game===selectedActionGame&&selectedActionGame&&keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===owner.executable&&!$('#edit-modal').classList.contains('hidden');
  try {
    const result=await invoke('pickArtwork',{type});
    if (!current() || result?.cancelled || !result?.path) return false;
    artworkDraft[type]={state:'set',asset:{path:result.path,file:result.path}};markArtworkDraftDirty(type);
    renderArtworkDraft();return true;
  } catch(error) { if(current())showError(error,libraryNotice);return false; }
  finally { if(artworkPathRequests.get(type)===owner)artworkPathRequests.delete(type); }
}
function markArtworkDraftDirty(type){
  artworkDraft.dirty[type]=true;
  if(editDraft)++editDraft.artworkEdits;
}
function clearArtwork(type) { artworkPathRequests.delete(type);artworkDraft[type] = { state: "deleted", asset: null }; markArtworkDraftDirty(type); renderArtworkDraft(); showNotice(`${artworkLabel(type)}已标记删除；点击“保存内容”后应用。`, false, libraryNotice); }
function moveArtworkCandidateFocus(card, key) {
  const cards = [...document.querySelectorAll("#artwork-search-list .artwork-candidate")];
  if (!cards.includes(card) || cards.length < 2) return false;
  return moveSpatialFocus(cards, key, card);
}
function artworkProviderLabel(provider) {
  if (provider === "steam-cdn" || provider === "steam-store") return "Steam 官方";
  if (provider === "playnite-igdb") return "Playnite-IGDB";
  if (provider === "baidu-image") return "百度图片";
  return provider || "图片候选";
}
function artworkCandidateFallbackTitle(candidate) {
  if (candidate?.provider === "steam-cdn") return "Steam 官方候选";
  if (candidate?.provider === "playnite-igdb") return "Playnite-IGDB 候选";
  if (candidate?.provider === "baidu-image") return "百度图片候选";
  return "图片候选";
}
function artworkCandidateKey(candidate) { return `${candidate?.provider || ''}|${candidate?.url || candidate?.previewUrl || ''}`; }
function artworkCandidateIsSteam(candidate) { return ['steam-store', 'steam-cdn', 'steam'].includes(String(candidate?.provider || '').toLocaleLowerCase()); }
function artworkCandidateFallback(candidate) {
  const failedProvider = String(candidate?.provider || '').toLocaleLowerCase();
  const candidates = artworkCandidates.filter(item => {
    if (!item?.url || artworkUnavailableUrls.has(artworkCandidateKey(item))) return false;
    const provider = String(item.provider || '').toLocaleLowerCase();
    if (artworkCandidateIsSteam(candidate)) return provider === 'playnite-igdb' || provider === 'baidu-image';
    if (failedProvider === 'playnite-igdb') return provider === 'baidu-image';
    return false;
  });
  const rank = item => String(item?.provider || '').toLocaleLowerCase() === 'playnite-igdb' ? 0 : 1;
  return candidates.sort((left, right) => rank(left) - rank(right) || Number(right?.preferred) - Number(left?.preferred) || Number(right?.score || 0) - Number(left?.score || 0))[0] || null;
}
function artworkCandidateCard(candidate) {
  const key = artworkCandidateKey(candidate);
  return [...document.querySelectorAll('#artwork-search-list .artwork-candidate')]
    .find(item => item.dataset.candidateKey === key) || null;
}
function artworkSearchContext() {
  return { token:artworkTaskToken, epoch:silentRefreshEpoch, editEpoch:editPresentationEpoch, dataRoot:normalizedUiPath(snapshot.dataRoot), directory:keyFor(selectedActionGame||{}), executable:selectedActionGame?.primaryExecutable||'', searchKey:selectedActionGame?artworkSearchCacheKey(selectedActionGame,artworkSearchType):'', slot:artworkSearchSlot, type:artworkSearchType };
}
function artworkSearchContextCurrent(context) {
  const modal=$('#artwork-search-modal');
  return Boolean(modal?.isConnected && context && selectedActionGame && !silentRefreshClosed && context.epoch===silentRefreshEpoch && context.editEpoch===editPresentationEpoch && context.dataRoot===normalizedUiPath(snapshot.dataRoot) && context.directory===keyFor(selectedActionGame) && context.token===artworkTaskToken && normalizedUiPath(context.executable)===normalizedUiPath(selectedActionGame.primaryExecutable||'') &&
    context.slot===artworkSearchSlot && context.type===artworkSearchType && context.searchKey===artworkSearchCacheKey(selectedActionGame,context.type) && !modal.classList.contains('hidden'));
}
let artworkSearchPresentationOwner=null,artworkSearchFocusFrame=0,visibleArtworkGallery=null;
function cancelArtworkSearchFocus(){if(artworkSearchFocusFrame)cancelAnimationFrame(artworkSearchFocusFrame);artworkSearchFocusFrame=0;}
function retireArtworkSearchPresentation(hide=false){
  artworkSearchPresentationOwner=null;cancelArtworkSearchFocus();
  if(hide){visibleArtworkGallery=null;artworkCandidates=[];$('#artwork-search-modal')?.classList.add('hidden');}
}
function artworkSearchPresentationCurrent(owner){return Boolean(owner&&owner===artworkSearchPresentationOwner&&!silentRefreshClosed&&owner.epoch===silentRefreshEpoch&&owner.current());}
function beginArtworkSearchPresentation(current){retireArtworkSearchPresentation();return artworkSearchPresentationOwner={epoch:silentRefreshEpoch,current,render:null,focusTarget:null,onError:null};}
function presentArtworkSearch(owner=artworkSearchPresentationOwner){
  if(!artworkSearchPresentationCurrent(owner)||!libraryRenderAllowed())return;
  if(owner.render){
    const render=owner.render;owner.render=null;
    try{render();}catch(error){const fallback=owner.onError;owner.onError=null;if(fallback)fallback(error);else showError(error,libraryNotice);}
  }
  if(artworkSearchPresentationCurrent(owner)&&!artworkSearchFrozen&&!owner.checkingArtwork&&owner.artworkDeliveries?.length)void presentArtworkDelivery(owner);
}
function queueArtworkSearchPresentation(owner,render){if(!artworkSearchPresentationCurrent(owner))return false;owner.render=render;presentArtworkSearch(owner);return true;}
function rejectArtworkResult(result,key){
  if(artworkPrefetchCache.get(key)?.result===result)discardArtworkPrefetchEntry(key);
  const gallery=visibleArtworkGallery;
  if(gallery&&artworkGalleryCurrent(gallery)&&gallery.result!==result)return;
  visibleArtworkGallery=null;artworkCandidates=[];artworkUnavailableUrls.clear();cancelArtworkSearchFocus();
  if(artworkSearchPresentationOwner)artworkSearchPresentationOwner.focusTarget=null;
  $('#artwork-search-list').innerHTML=libraryControls('<div class="search-loading error">搜索结果已失效</div>');
  $('#artwork-search-summary').textContent=libraryText('搜索结果已失效，请重新搜索。');
  $('#artwork-search-empty').classList.add('hidden');
}
async function presentArtworkDelivery(owner){
  const {result,key,admit}=owner.artworkDeliveries[0];
  const epoch=artworkSearchViewEpoch;
  owner.checkingArtwork=true;
  let failure;
  try{await checkArtworkSearchPower(result);}catch(error){failure=error;}
  finally{owner.checkingArtwork=false;}
  if(!artworkSearchPresentationCurrent(owner))return;
  if(epoch!==artworkSearchViewEpoch||!libraryRenderAllowed()||artworkSearchFrozen){presentArtworkSearch(owner);return;}
  owner.artworkDeliveries.shift();
  try{if(failure)rejectArtworkResult(result,key);else admit();}
  catch(error){if(owner.onError)owner.onError(error);else showError(error,libraryNotice);}
  finally{presentArtworkSearch(owner);}
}
function queueCheckedArtworkSearch(owner,result,key,admit=()=>renderArtworkCandidates(result,owner),reject){
  if(key!=null){
    if(!artworkSearchPresentationCurrent(owner))return false;
    // Two deliveries of the same result still require two publication checks.
    (owner.artworkDeliveries??=[]).push({result,key,admit});
    presentArtworkSearch(owner);
    return true;
  }
  const render=async()=>{
    if(artworkSearchFrozen){owner.render=render;return;}
    const epoch=artworkSearchViewEpoch;
    let failure;
    try{await checkArtworkSearchPower(result);}catch(error){failure=error;}
    if(!artworkSearchPresentationCurrent(owner))return;
    if(epoch!==artworkSearchViewEpoch||!libraryRenderAllowed()||artworkSearchFrozen){
      owner.render=render;
      if(!artworkSearchFrozen)presentArtworkSearch(owner);
      return;
    }
    if(!failure){try{admit();}catch(error){if(owner.onError)owner.onError(error);else showError(error,libraryNotice);}return;}
    if(reject){reject(failure);return;}
    if(artworkPrefetchCache.get(key)?.result===result)discardArtworkPrefetchEntry(key);
    $('#artwork-search-list').innerHTML=libraryControls('<div class="search-loading error">搜索结果已失效</div>');
  };
  return queueArtworkSearchPresentation(owner,render);
}
function queueArtworkCandidatePresentation(context,render){
  if(!artworkSearchContextCurrent(context))return false;
  let owner=artworkSearchPresentationOwner;
  if(!artworkSearchPresentationCurrent(owner))owner=beginArtworkSearchPresentation(()=>artworkSearchContextCurrent(context));
  const previous=owner.render;
  return queueArtworkSearchPresentation(owner,()=>{if(previous)previous();if(artworkSearchContextCurrent(context))render();});
}
function requestArtworkSearchFocus(target,owner=artworkSearchPresentationOwner,context=artworkSearchContext()){
  if(!target)return;if(owner)owner.focusTarget=target;cancelArtworkSearchFocus();
  const current=()=>owner?artworkSearchPresentationCurrent(owner)&&owner.focusTarget===target:artworkSearchContextCurrent(context);
  const focusPowerCurrent=()=>!target.matches('.artwork-candidate:not([data-video-candidate])')||
    (artworkGalleryCurrent(visibleArtworkGallery)&&visibleArtworkGallery.epoch===artworkSearchViewEpoch&&!artworkSearchFrozen);
  if(!current()||!libraryRenderAllowed())return;
  artworkSearchFocusFrame=requestAnimationFrame(()=>{artworkSearchFocusFrame=0;if(!current()||!libraryRenderAllowed()||activeWorkspaceModal()!==$('#artwork-search-modal')||!target.isConnected||!focusPowerCurrent())return;if(owner)owner.focusTarget=null;target.focus({preventScroll:true});});
}
function artworkGalleryCurrent(gallery){
  return Boolean(gallery&&gallery===visibleArtworkGallery&&artworkSearchContextCurrent({...gallery.context,token:artworkTaskToken}));
}
async function presentArtworkDownloadReceipt(gallery=visibleArtworkGallery){
  const receipt=gallery?.downloadReceipt;
  if(!receipt||receipt.checking)return false;
  const ownsReceipt=()=>artworkGalleryCurrent(gallery)&&gallery.downloadReceipt===receipt&&receipt.current();
  if(!ownsReceipt()){gallery.downloadReceipt=null;return false;}
  if(!libraryRenderAllowed()||artworkSearchFrozen)return false;
  const epoch=artworkSearchViewEpoch;
  receipt.checking=true;
  let failure;
  try{await checkArtworkSearchPower(gallery.result);}catch(error){failure=error;}
  finally{receipt.checking=false;}
  if(!ownsReceipt()){
    if(gallery.downloadReceipt===receipt)gallery.downloadReceipt=null;
    return false;
  }
  if(epoch!==artworkSearchViewEpoch||!libraryRenderAllowed()||artworkSearchFrozen){
    if(libraryRenderAllowed()&&!artworkSearchFrozen)void presentArtworkDownloadReceipt(gallery);
    return false;
  }
  gallery.downloadReceipt=null;
  if(failure){
    if(String(failure?.message||failure)==='media-power-superseded')rejectArtworkResult(gallery.result,gallery.context.searchKey);
    else showError(failure,libraryNotice);
    return false;
  }
  try{receipt.apply();return true;}
  catch(error){showError(error,libraryNotice);return false;}
}
async function recheckVisibleArtworkGallery(){
  const gallery=visibleArtworkGallery;
  if(!gallery||!artworkGalleryCurrent(gallery)||!libraryRenderAllowed()||artworkSearchFrozen||gallery.epoch===artworkSearchViewEpoch||gallery.checking)return;
  const epoch=artworkSearchViewEpoch;
  gallery.checking=true;
  try{
    await checkArtworkSearchPower(gallery.result);
  }catch(error){
    if(artworkGalleryCurrent(gallery)&&epoch===artworkSearchViewEpoch&&libraryRenderAllowed()&&!artworkSearchFrozen)rejectArtworkResult(gallery.result,gallery.context.searchKey);
    return;
  }finally{
    gallery.checking=false;
    if(epoch!==artworkSearchViewEpoch)void recheckVisibleArtworkGallery();
  }
  if(!artworkGalleryCurrent(gallery)||epoch!==artworkSearchViewEpoch||!libraryRenderAllowed()||artworkSearchFrozen)return;
  gallery.epoch=epoch;
  const tasks=gallery.previewTasks.splice(0);
  for(const task of tasks){if(artworkGalleryCurrent(gallery))task();}
  const owner=artworkSearchPresentationOwner;
  if(artworkSearchPresentationCurrent(owner)&&owner.focusTarget)requestArtworkSearchFocus(owner.focusTarget,owner);
}
async function fallbackArtworkCandidate(candidate, card, reason = 'preview', context = artworkSearchContext()) {
  // Loading a thumbnail is not user consent to download or apply another image.
  // Old cards may dispatch errors after a new game/slot has already been opened.
  if (!artworkSearchContextCurrent(context) || !artworkCandidates.includes(candidate) || (card && !card.isConnected)) return false;
  if(!libraryRenderAllowed()){queueArtworkCandidatePresentation(context,()=>{void fallbackArtworkCandidate(candidate,card,reason,context).catch(error=>{if(artworkSearchContextCurrent(context))showError(error,libraryNotice);});});return true;}
  const key = artworkCandidateKey(candidate);
  if (!key || artworkUnavailableUrls.has(key)) return false;
  const distinctPreview = reason === 'preview' && candidate.previewUrl && candidate.previewUrl !== candidate.url;
  if (!distinctPreview) artworkUnavailableUrls.add(key);
  if (card) {
    card.disabled = !distinctPreview;
    card.classList.add('unavailable');
    card.setAttribute('aria-disabled', String(!distinctPreview));
    const preview = card.querySelector('.artwork-candidate-preview');
    if (preview) preview.textContent = libraryText(distinctPreview ? '预览失败，仍可点击下载原图' : artworkCandidateIsSteam(candidate) ? 'Steam 图片不可用' : '图片候选不可用');
  }
  const fallback = artworkCandidateFallback(candidate);
  if (!fallback) {
    showNotice('当前图片不可用；可选择其他候选，或返回后指定图片。', true, libraryNotice);
    return false;
  }
  const label = artworkProviderLabel(fallback.provider);
  const fallbackCard = artworkCandidateCard(fallback);
  if (fallbackCard && !fallbackCard.disabled) fallbackCard.focus({ preventScroll: true });
  showNotice(`${artworkCandidateIsSteam(candidate) ? 'Steam' : '当前'}图片${reason === 'preview' ? '预览' : '下载'}失败，已切换到${label}候选，请点击选择。`, false, libraryNotice);
  return true;
}
function renderArtworkCandidates(result,owner=artworkSearchPresentationOwner) {
  const context = artworkSearchContext();
  context.artworkSearchPower=result.artworkSearchPower;
  const gallery=visibleArtworkGallery={result,context,epoch:artworkSearchViewEpoch,previewTasks:[]};
  const previewCurrent=()=>artworkGalleryCurrent(gallery)&&gallery.epoch===artworkSearchViewEpoch&&!artworkSearchFrozen;
  const presentPreview=task=>queueArtworkCandidatePresentation(context,()=>{
    if(!artworkGalleryCurrent(gallery))return;
    if(previewCurrent())task();
    else{gallery.previewTasks.push(task);void recheckVisibleArtworkGallery();}
  });
  artworkCandidates = Array.isArray(result?.candidates) ? result.candidates.filter(candidate => candidate?.url || candidate?.previewUrl) : [];
  artworkUnavailableUrls.clear();
  $("#artwork-search-title").textContent = libraryText(`选择${artworkLabel(artworkSearchSlot)}`);
  $("#artwork-search-summary").textContent = libraryText(`${result?.query || artworkSearchQuery(selectedActionGame)} · ${artworkCandidates.length} 个候选 · ${result?.filterInstruction || "已过滤过小图片"}`);
  const list = $("#artwork-search-list"); list.dataset.artworkType = artworkSearchSlot; list.replaceChildren();
  $("#artwork-search-empty").classList.toggle("hidden", artworkCandidates.length !== 0);
  for (const candidate of artworkCandidates) {
    const card = document.createElement("button"); card.type = "button"; card.className = "artwork-candidate"; card.tabIndex = 0;
    card.dataset.candidateKey = artworkCandidateKey(candidate);
    const dimensions = `${Number(candidate.width || 0)}×${Number(candidate.height || 0)}`;
    card.innerHTML = `<span class="artwork-candidate-preview"><img src="${escapeHtml(candidate.previewUrl || candidate.url)}" alt="候选图片" loading="lazy"></span><strong class="artwork-candidate-title">${escapeHtml(candidate.title || artworkCandidateFallbackTitle(candidate))}</strong><span class="artwork-candidate-meta"><span>${escapeHtml(artworkProviderLabel(candidate.provider))}</span><span>${dimensions}</span><span>${candidate.preferred ? "优选" : "合格"}</span></span>`;
    card.addEventListener("click", () => applyArtworkCandidate(candidate, card, context));
     card.addEventListener("keydown", event => {
       if (event.target !== card) return;
       if (event.key === "Enter" || event.key === " ") {
         event.preventDefault();
         event.stopPropagation();
         applyArtworkCandidate(candidate, card, context);
         return;
       }
       if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
         // Candidate cards own the complete directional event, including
         // edge presses. An edge press must stay in this grid and must not
         // fall through to modal-level linear navigation.
         event.preventDefault();
         event.stopPropagation();
         if(previewCurrent()&&libraryRenderAllowed())moveArtworkCandidateFocus(card, event.key);
       }
     });
     const image = card.querySelector("img");
     image?.addEventListener("load", () => {
       // A Steam "_2x" filename is not proof of doubled pixel dimensions.
       if (!artworkSearchContextCurrent(context) || (candidate.previewUrl && candidate.previewUrl !== candidate.url)) return;
       presentPreview(()=>{if(!card.isConnected||!artworkCandidates.includes(candidate))return;const dimensionsLabel=card.querySelector(".artwork-candidate-meta")?.children[1];if(dimensionsLabel&&image.naturalWidth>0&&image.naturalHeight>0)dimensionsLabel.textContent=libraryText(`${image.naturalWidth}×${image.naturalHeight}`);});
     }, { once: true });
     image?.addEventListener("error", () => {
       presentPreview(()=>{
         fallbackArtworkCandidate(candidate,card,'preview',context).catch(error=>{if(previewCurrent())showError(error,libraryNotice);});
       });
     }, { once: true });
    list.appendChild(card);
  }
  requestArtworkSearchFocus(list.querySelector(".artwork-candidate"),owner,context);
}
async function applyArtworkCandidate(candidate, card, galleryContext) {
  const gallery=visibleArtworkGallery,epoch=artworkSearchViewEpoch;
  const intentToken=artworkTaskToken,slot=galleryContext?.slot,editor=editDraft,draft=artworkDraft;
  const previousArtwork=draft[slot],previousDirty=draft.dirty[slot],picker=artworkPathRequests.get(slot);
  const targetUnchanged=()=>editDraft===editor&&artworkDraft===draft&&draft[slot]===previousArtwork&&draft.dirty[slot]===previousDirty;
  const selectable=()=>gallery?.context===galleryContext&&artworkGalleryCurrent(gallery)&&epoch===artworkSearchViewEpoch&&
    artworkTaskToken===intentToken&&targetUnchanged()&&artworkPathRequests.get(slot)===picker&&
    libraryRenderAllowed()&&!artworkSearchFrozen&&candidate?.url&&!downloadingCandidateUrl&&card?.isConnected&&
    artworkCandidates.includes(candidate)&&!artworkUnavailableUrls.has(artworkCandidateKey(candidate));
  if(!selectable())return false;
  try{await checkArtworkSearchPower(gallery.result);}
  catch(error){if(selectable())rejectArtworkResult(gallery.result,galleryContext.searchKey);return false;}
  if(!selectable())return false;
  const context = artworkSearchContext();
  artworkPathRequests.delete(context.slot);
  const token = ++artworkTaskToken;
  context.token = token;
  artworkTaskInFlight = true;
  downloadingCandidateUrl = candidate.url; card?.classList.add("loading"); card?.setAttribute("aria-busy", "true");
  const canApply=()=>artworkSearchContextCurrent(context)&&targetUnchanged()&&!artworkPathRequests.has(slot);
  let presentResult=null;
  try {
    const result = await invokeArtworkSearchBound(galleryContext.artworkSearchPower,"downloadArtworkCandidate", { ...(nativeCoverTarget(selectedActionGame)||{executable:context.executable}), type:context.type, url:candidate.url }, ARTWORK_SEARCH_TIMEOUT_MS);
    if (!canApply()) return false;
    if (typeof result?.path !== 'string' || !result.path.trim()) throw new Error('图片下载没有返回有效文件，请选择其他候选。');
    // Hold only the receipt; a resume can recheck it without replaying the download.
    gallery.downloadReceipt={current:canApply,apply:()=>{
      artworkDraft[context.slot]={state:"set",asset:{path:result.path,file:result.path,width:result.width,height:result.height,provider:candidate.provider||"baidu-image",source:"search"}};
      markArtworkDraftDirty(context.slot);
      visibleArtworkGallery=null;
      $("#artwork-search-modal").classList.add("hidden");renderArtworkDraft();ownerFocusForCover(context.slot);showNotice(artworkLabel(context.slot)+"已下载，请点击“保存内容”。",false,libraryNotice);
    }};
    return await presentArtworkDownloadReceipt(gallery);
  } catch (error) {
    if (canApply() && !String(error?.message || error).includes("CANCELLED")) {
      presentResult=async()=>{
        if(!artworkGalleryCurrent(gallery)||!canApply())return;
        if(String(error?.message||error)==='media-power-superseded'){rejectArtworkResult(gallery.result,galleryContext.searchKey);return;}
        const switched=await fallbackArtworkCandidate(candidate,card,'download',context);if(!switched&&artworkSearchContextCurrent(context))showError(error,libraryNotice);
      };
    }
    return false;
  } finally {
    // An older/cancelled request must not clear a newer request's busy guard.
    if (token === artworkTaskToken) { artworkTaskInFlight = false; downloadingCandidateUrl = ""; if(selectedActionGame)renderArtworkDraft(); }
    queueArtworkCandidatePresentation(context,()=>{card?.classList.remove("loading");card?.removeAttribute("aria-busy");const task=presentResult?.();if(task?.catch)task.catch(error=>{if(artworkSearchContextCurrent(context))showError(error,libraryNotice);});});
  }
}
function ownerFocusForCover(type) {
  if(type==='cover'||type==='long')$(`#artwork-${type}-preview`)?.focus({preventScroll:true});
}
async function searchArtwork(type) {
  artworkPathRequests.delete(['cover','long','wallpaper'].includes(type)?type:'cover');
  document.getElementById('artwork-video-quality-row')?.classList.add('hidden');
  $('#artwork-video-title-form').classList.add('hidden');
  if (!selectedActionGame) { showNotice("请先打开一个游戏卡片的编辑页面。", true, libraryNotice); return; }
  const token = ++artworkTaskToken;
  visibleArtworkGallery=null;
  downloadingCandidateUrl = '';
  artworkTaskInFlight = true;
  artworkSearchSlot = ['cover', 'long', 'wallpaper'].includes(type) ? type : 'cover';
  artworkSearchType = artworkSearchTypeForSlot(artworkSearchSlot);
  document.querySelector('#artwork-search-modal .eyebrow').textContent=libraryText('图片候选');
  $("#artwork-search-title").textContent = libraryText(`选择${artworkLabel(artworkSearchSlot)}`);
  $("#artwork-search-summary").textContent = libraryText("正在搜索：" + artworkSearchQuery(selectedActionGame) + " · 弱网下仍可返回");
  $("#artwork-search-list").dataset.artworkType = artworkSearchSlot;
  $("#artwork-search-list").innerHTML = libraryControls('<div class="search-loading"><strong>正在获取候选图片</strong><span>搜索完成后可直接选择素材</span></div>');
  $("#artwork-search-empty").classList.add("hidden");
  $("#artwork-search-modal").classList.remove("hidden");
  const game=selectedActionGame,context=artworkSearchContext(),key=artworkSearchCacheKey(game,artworkSearchType),owner=beginArtworkSearchPresentation(()=>artworkSearchContextCurrent(context)&&artworkSearchCacheKey(selectedActionGame,context.type)===key);
  owner.restoreFocus=()=>ownerFocusForCover(context.slot);
  try { const result = await ensureArtworkSearch(game, artworkSearchType); queueCheckedArtworkSearch(owner,result,key); }
  catch (error) { if (!String(error?.message || error).includes("CANCELLED")) queueArtworkSearchPresentation(owner,()=>{ $("#artwork-search-list").innerHTML = libraryControls('<div class="search-loading error">搜索失败，可返回后改用“指定图片”</div>'); showError(error, libraryNotice); }); }
  finally { if (token === artworkTaskToken) artworkTaskInFlight = false; }
}
function cancelArtworkTask() {
  const owner=artworkSearchPresentationOwner;
  const restoreFocus=artworkSearchPresentationCurrent(owner)?owner.restoreFocus:null;
  retireArtworkSearchPresentation();visibleArtworkGallery=null;artworkTaskToken++;artworkTaskInFlight=false;downloadingCandidateUrl='';
  $('#artwork-search-modal')?.classList.add('hidden');invoke('cancelArtwork').catch(()=>{});
  if(selectedActionGame)renderArtworkDraft();restoreFocus?.();
}
function syncArtworkDraftToEdit() {
  if (!selectedActionGame || !editDraft?.game) return;
  selectedActionGame.override = { ...(selectedActionGame.override || {}) };
  selectedActionGame.override.artworkProtection = { ...(selectedActionGame.override.artworkProtection || {}) };
  for (const type of ["cover", "long", "wallpaper"]) {
    const slot = artworkDraft[type];
    if (!artworkDraft.dirty[type]) continue;
    if (slot?.state === "set" && slot.asset) {
      selectedActionGame.override[type] = { ...slot.asset, path: slot.asset.path || slot.asset.file || slot.asset.portableFile || slot.asset.url || "" };
      selectedActionGame.override.artworkProtection[type] = "manual";
    } else if (slot?.state === "deleted") {
      delete selectedActionGame.override[type];
      selectedActionGame.override.artworkProtection[type] = "deleted";
    }
    editDraft.artworkChanged[type] = true;
  }
  if (!Object.keys(selectedActionGame.override.artworkProtection).length) delete selectedActionGame.override.artworkProtection;
  editDraft.artworkDirty = editDraft.artworkDirty || artworkDraft.dirty.cover || artworkDraft.dirty.long || artworkDraft.dirty.wallpaper;
}
function confirmArtworkDraft() {
  syncArtworkDraftToEdit();
  renderEditDraft(selectedActionGame);
  showNotice('素材修改已更新，请点击“保存内容”。', false, libraryNotice);
}
function cancelArtworkEditor() {
  artworkPathRequests.clear();
  artworkDraft = artworkDraftFromGame(editDraft?.game || selectedActionGame);
  $('#edit-modal').classList.remove('hidden');
  $('#artwork-status').classList.add('hidden');
  renderArtworkDraft();
}
function preserveNewerEditorMedia(next,previous=snapshot) {
  if(normalizedUiPath(next?.dataRoot)!==normalizedUiPath(previous?.dataRoot))return next;
  const incoming=next?.gameMedia?.entries,current=previous?.gameMedia?.entries;
  if(!isWorkspaceRecord(incoming)||!isWorkspaceRecord(current))return next;
  let merged=null;
  for(const [key,entry] of Object.entries(incoming)){
    const prior=current[key];
    if(entry?.key===key&&prior?.key===key&&Number(prior.appId||0)===Number(entry.appId||0)&&Number(prior.bindingRevision||0)>Number(entry.bindingRevision||0)){
      merged||={...incoming};merged[key]=prior;
    }
  }
  return merged?{...next,gameMedia:{...next.gameMedia,entries:merged}}:next;
}
function rebaseSavedEditor(submitted,saved,refreshed,fields) {
  if(editDraft!==submitted||$('#edit-modal').classList.contains('hidden'))return;
  const nameLater=draftName()!==fields.name||submitted.nameEdits!==saved.nameEdits;
  const idLater=draftSteamId()!==fields.steamId||submitted.steamIdEdits!==saved.steamIdEdits;
  syncIdentityDraft();syncArtworkDraftToEdit();
  const primaryLater=submitted.primaryEdits!==saved.primaryEdits||normalizedUiPath(submitted.game.primaryExecutable)!==normalizedUiPath(saved.game.primaryExecutable);
  const bucketLater=submitted.bucket!==saved.bucket||submitted.bucketEdits!==saved.bucketEdits;
  const launchLater=submitted.launchEdits!==saved.launchEdits;
  const changed={};
  for(const type of ['cover','long','wallpaper'])changed[type]=
    JSON.stringify(submitted.game.override?.[type])!==JSON.stringify(saved.game.override?.[type])||
    submitted.game.override?.artworkProtection?.[type]!==saved.game.override?.artworkProtection?.[type]||
    submitted.artworkChanged[type]&&!saved.artworkChanged[type];
  const media=submitted.game.gameMedia;
  if(media?.key&&refreshed.gameMedia?.key===media.key&&Number(media.bindingRevision||0)>Number(refreshed.gameMedia.bindingRevision||0)){
    // Preferences saved independently while the editor batch was pending
    // remain authoritative over its older whole-library snapshot.
    refreshed={...refreshed,gameMedia:structuredClone(media)};
    snapshot.gameMedia.entries[media.key]=structuredClone(media);
  }
  const base=draftFor(refreshed);
  if(!nameLater&&!idLater&&!primaryLater&&!bucketLater&&!launchLater&&!Object.values(changed).some(Boolean))editDraft=base;
  else{
    const copy=(target,source,key)=>{if(Object.prototype.hasOwnProperty.call(source||{},key))target[key]=structuredClone(source[key]);else delete target[key];};
    submitted.original=base.original;submitted.originalBucket=base.originalBucket;submitted.identityBaseline=base.identityBaseline;
    submitted.artworkBaseline=base.artworkBaseline;
    submitted.nameEdits=nameLater?1:0;submitted.steamIdEdits=idLater?1:0;
    if(!nameLater)copy(submitted.game.override,refreshed.override,'name');
    if(!idLater)for(const field of ['steamId','igdbId','idCleared'])copy(submitted.game.override,refreshed.override,field);
    if(!primaryLater){submitted.primaryEdits=0;submitted.game.primaryExecutable=refreshed.primaryExecutable;submitted.game.steam=structuredClone(refreshed.steam||{});}
    if(!bucketLater){
      submitted.bucketRows=base.bucketRows;submitted.bucketEdits=0;applyEditorPrimaryBucketDraft(submitted);
    }
    if(!launchLater){
      copy(submitted.game.override,refreshed.override,'launchConfiguration');submitted.launchEdits=0;submitted.launchPatch={};
      if(primaryLater)applyEditorPrimaryLaunchDraft(submitted);
    }
    submitted.game.override.artworkProtection||={};
    for(const type of ['cover','long','wallpaper']){
      if(!changed[type]){copy(submitted.game.override,refreshed.override,type);copy(submitted.game.override.artworkProtection,refreshed.override?.artworkProtection,type);}
      submitted.artworkChanged[type]=changed[type];
    }
    if(!Object.keys(submitted.game.override.artworkProtection).length)delete submitted.game.override.artworkProtection;
    submitted.artworkDirty=Object.values(changed).some(Boolean);
    submitted.primaryDirty=normalizedUiPath(submitted.game.primaryExecutable)!==normalizedUiPath(refreshed.primaryExecutable);
    submitted.identityDirty=nameLater||idLater;
  }
  selectedActionGame=editDraft.game;
  if(!nameLater)$('#identity-name').value=editorIdentityName(selectedActionGame);
  if(!idLater)$('#identity-steam-id').value=formalSteamAppId(selectedActionGame);
  steamIdClearPending=selectedActionGame.override?.idCleared===true;
  artworkDraft=artworkDraftFromGame(selectedActionGame);
}
function editorSaveFeedbackCurrent() {
  return libraryRenderAllowed()&&activeWorkspaceModal()===$('#edit-modal')&&!workspaceDropdownCurrent(openWorkspaceDropdownState);
}
function sendLibraryEditorSaveFeedback(sequence,committed){
  try{
    window.chrome.webview.postMessage({id:0,command:'libraryEditorSaveFeedback',arguments:{sequence,committed}});
    return true;
  }catch{return false;}
}
function editorManualIdentity(override){
  return {steamId:String(override?.steamId??''),igdbId:String(override?.igdbId??''),idCleared:override?.idCleared===true};
}
function editorArtworkSlot(row,slot){
  let asset=row?.[slot]??null;
  if(isWorkspaceRecord(asset)){
    asset={...asset};delete asset.available;
    if(Object.hasOwn(asset,'editorStoredPortableFile')){
      if(asset.editorStoredPortableFile===null)delete asset.portableFile;
      else asset.portableFile=asset.editorStoredPortableFile;
      delete asset.editorStoredPortableFile;
    }
  }
  return {asset,legacy:row?.artwork?.[slot]??null,policy:row?.artworkProtection?.[slot]??null,
    revision:slot==='wallpaper'?row?.wallpaperSourceRevision??null:null};
}
function editorArtworkBaseline(exe,aliases,appId,native){
  const slots={};
  for(const slot of ['cover','long','wallpaper']){
    const rows=Object.fromEntries(aliases.map(([key,row])=>[key,editorArtworkSlot(row,slot)])
      .filter(([,value])=>Object.values(value).some(part=>part!==null)));
    if(rows[exe]&&Object.entries(rows).some(([key,value])=>key!==exe&&JSON.stringify(value)===JSON.stringify(rows[exe])))delete rows[exe];
    slots[slot]={rows,native:editorArtworkSlot(native,slot)};
  }
  return {appId,slots};
}
function editorArtworkReadbackMatches(next,args,refreshed){
  const receipt=next.artworkSave,nativeCover=typeof args.nativeSteamAppId==='string';
  if(!receipt||receipt.nativeCover!==nativeCover||receipt.nativeAppId!==args.editorArtworkTargetAppId||
     (isNativeSteamGame(refreshed)?String(refreshed.nativeSteamAppId||''):'')!==args.editorArtworkTargetAppId||
     keyFor(refreshed)!==normalizedUiPath(args.gameDirectory)||
     (nativeCover?receipt.key!==args.nativeSteamAppId||nativeCoverTarget(refreshed)?.nativeSteamAppId!==args.nativeSteamAppId
       :normalizedUiPath(receipt.key)!==normalizedUiPath(args.executable)||normalizedUiPath(refreshed.primaryExecutable)!==normalizedUiPath(args.executable)))return false;
  const overrides=next.manualOverrides,table=nativeCover?overrides?.nativeCovers:overrides?.items;
  const row=table?.[receipt.key],slots=Object.keys(args.editorExpectedArtwork);
  if(!isWorkspaceRecord(row)||!isWorkspaceRecord(receipt.slots)||Object.keys(receipt.slots).length!==slots.length)return false;
  return slots.every(slot=>{
    const actual=editorArtworkSlot(row,slot),expected=receipt.slots[slot],path=args[slot+'Path'];
    if(!isWorkspaceRecord(expected)||JSON.stringify(actual)!==JSON.stringify(expected))return false;
    return args['clear'+slot[0].toUpperCase()+slot.slice(1)]?actual.policy==='deleted'&&actual.asset===null:
      actual.policy==='manual'&&actual.asset?.file===path&&Boolean(actual.asset.portableFile)&&(nativeCover||row[slot]?.available===true);
  });
}
function editorSaveOperationVerifiable({command,arguments:args}){
  return (command==='setPrimary'&&typeof args.previousExecutable==='string')||
    (command==='saveManualName'&&typeof args.editorExpectedName==='string')||
    (command==='saveLaunchConfiguration'&&Object.hasOwn(args,'editorExpectedLaunch'))||
    (command==='saveArtworkOverride'&&isWorkspaceRecord(args.editorExpectedArtwork))||
    (command==='setBucket'&&typeof args.editorExpectedBucket==='string')||
    Boolean(args.editorExpectedIdentity&&(command==='clearManualSteamId'||command==='identifyOne'&&args.steamId));
}
function confirmEditorSaveFeedback(intent,next,operations,refreshed){
  if(!intent||libraryEditorSaveFeedback!==intent)return;
  libraryEditorSaveFeedback=null;
  const receipt=next?.editorSaveFeedback;
  if(!editorSaveFeedbackCurrent()||intent.draft!==editDraft||intent.epoch!==editPresentationEpoch||!refreshed||
     !intent.dataRoot||normalizedUiPath(next?.dataRoot)!==intent.dataRoot||
     next?.readOnly===true||next?.dataValidationWarnings?.length||receipt?.operations!==operations.length||
     !Number.isSafeInteger(receipt.changed)||receipt.changed<1||receipt.changed>operations.length)return;
  const matches=operations.every(({command,arguments:args})=>{
    if(command==='saveArtworkOverride')return intent.draft.artworkEdits===intent.artworkEdits&&intent.draft.primaryEdits===intent.primaryEdits&&
      editorArtworkReadbackMatches(next,args,refreshed);
    if(command==='setPrimary'){
      const key=normalizedUiPath(args.gameDirectory),executable=normalizedUiPath(args.executable);
      const choice=next.config?.manualPrimary?.[key];
      const inventory=Array.isArray(next.library?.games)?next.library.games.filter(game=>normalizedUiPath(game?.gameDirectory)===key):[];
      return intent.draft.primaryEdits===intent.primaryEdits&&normalizedUiPath(intent.draft.game.primaryExecutable)===executable&&
        !isNativeSteamGame(refreshed)&&!refreshed.mediaOnly&&choice?.source==='user'&&choice.locked===true&&choice.protectedFromAutomaticOverwrite===true&&
        normalizedUiPath(choice.gameDirectory)===key&&normalizedUiPath(choice.exe)===executable&&inventory.length===1&&
        inventory[0].status==='ready'&&inventory[0].selectionSource==='manual'&&inventory[0].selectionLocked===true&&
        normalizedUiPath(inventory[0].primaryExecutable)===executable;
    }
    if(command==='saveManualName')return intent.draft.nameEdits===intent.nameEdits&&draftName()===intent.name&&(refreshed.override?.name||'')===args.name;
    if(command==='setBucket'){
      const key=normalizedUiPath(args.gameDirectory),row=next.config?.manualBuckets?.[key];
      if(args.editorExpectedBucketRows){
        const executable=normalizedUiPath(args.expectedPrimary),previous=normalizedUiPath(args.editorPreviousPrimary),receipt=next.editorBucketSave;
        if(intent.draft.bucketEdits!==intent.bucketEdits||intent.draft.bucket!==args.bucket||
           normalizedUiPath(intent.draft.game.primaryExecutable)!==executable||
           !isWorkspaceRecord(next.config?.manualBuckets)||!isWorkspaceRecord(receipt?.rows)||
           normalizedUiPath(receipt.gameDirectory)!==key||normalizedUiPath(receipt.primaryExecutable)!==executable||
           normalizedUiPath(receipt.previousExecutable)!==previous||receipt.bucket!==args.bucket)return false;
        const rows=editorBucketRows(next.config.manualBuckets,key,new Set([previous,executable])),keys=Object.keys(rows);
        const opening=args.editorExpectedBucketRows;
        return Object.keys(opening).every(spelling=>Object.hasOwn(rows,spelling))&&
          keys.length===Object.keys(receipt.rows).length&&keys.every(spelling=>{
          const actual=rows[spelling],expected=receipt.rows[spelling];
          return (spelling===key?normalizedUiPath(actual.gameDirectory)===key:opening[spelling]?.gameDirectory===actual.gameDirectory)&&
            expected?.bucket===actual.bucket&&expected.gameDirectory===actual.gameDirectory&&(!actual.bucket||actual.bucket===args.bucket);
        })&&editorBucketForRows(rows,key,executable)===args.bucket;
      }
      return intent.draft.bucketEdits===intent.bucketEdits&&intent.draft.bucket===args.bucket&&
        normalizedUiPath(intent.draft.game.primaryExecutable)===normalizedUiPath(args.expectedPrimary)&&
        row?.bucket===args.bucket&&normalizedUiPath(row.gameDirectory)===key;
    }
    if(command==='clearManualSteamId'||command==='identifyOne'){
      if(isNativeSteamGame(refreshed)||refreshed.mediaOnly||intent.draft.steamIdEdits!==intent.steamIdEdits||draftSteamId()!==intent.steamId)return false;
      const saved=editorManualIdentity(refreshed.override);
      return !saved.igdbId&&(command==='clearManualSteamId'?saved.idCleared&&!saved.steamId:!saved.idCleared&&saved.steamId===args.steamId);
    }
    return command==='saveLaunchConfiguration'&&next.launchSave?.saved===true&&next.launchSave.scriptSync!=='preserved'&&
      intent.draft.launchEdits===intent.launchEdits&&
      Object.entries(args.configuration).every(([key,value])=>next.launchSave.configuration?.[key]===value&&
        refreshed.override?.launchConfiguration?.[key]===value);
  });
  if(matches)sendLibraryEditorSaveFeedback(intent.sequence,true);
}
async function persistEditDraft(onArtworkSaved,withFeedback=false) {
  if(!editDraft?.game)return false;
  const submitted=editDraft,key=keyFor(submitted.game),dataRoot=normalizedUiPath(snapshot.dataRoot);
  if(typeof submitted.mediaDataRoot==='string'&&submitted.mediaDataRoot!==dataRoot){showNotice('游戏库目录已变化，请重新打开这张卡片后再保存。',true,libraryNotice);return false;}
  const previousTask=editorSaveTasks.get(key);
  if(previousTask?.phase==='running'){if(previousTask.dataRoot!==undefined&&previousTask.dataRoot!==dataRoot)showNotice('同一路径的保存任务仍在处理，请完成后再保存。',true,libraryNotice);return false;}
  const inputSteamId=draftSteamId();
  if(!isNativeSteamGame(submitted.game)&&inputSteamId&&!validSteamAppIdInput(inputSteamId)){
    showNotice('Steam AppID 必须是 1 到 2147483647 的整数。',true,libraryNotice);return false;
  }
  syncIdentityDraft();syncArtworkDraftToEdit();
  // The accepted submission owns its values even after Back clears the form.
  const saved=structuredClone(submitted),game=saved.game,original=saved.original;
  const submittedFields={name:draftName(),steamId:draftSteamId()};
  const operations=[],missingPrimary=nativeEditorMissingPrimary(game);
  const add=(command,args)=>{if(!missingPrimary||command==='setBucket')operations.push({command,arguments:args});};
  const target=normalizedUiPath(game.primaryExecutable),primaryChanged=target!==normalizedUiPath(original.primaryExecutable);
  if(primaryChanged)add('setPrimary',{gameDirectory:game.gameDirectory,executable:game.primaryExecutable,previousExecutable:original.primaryExecutable||''});
  const originalName=original.override?.name||'',name=game.override?.name||'';
  const targetBaseline=saved.primaryBaselines?.[target],targetName=primaryChanged?targetBaseline?.name:originalName;
  const explicitName=saved.nameEdits>0||submittedFields.name!==saved.identityBaseline.name;
  if(primaryChanged&&typeof targetName!=='string'){
    showNotice('无法确认候选主程序的编辑配置，请重新打开这张卡片后再保存。',true,libraryNotice);return false;
  }
  // Carry an old name only into an empty target; only explicit edits may replace or clear it.
  if(primaryChanged?(explicitName||Boolean(name&&!targetName)):name!==targetName)
    add('saveManualName',{executable:game.primaryExecutable,name,clearName:!name,editorExpectedName:targetName,
      ...(primaryChanged?{gameDirectory:game.gameDirectory}:{})});
  const originalId=String(formalSteamAppId(original)||''),id=game.override?.idCleared?'':String(game.override?.steamId||'');
  const targetIdentity=primaryChanged?targetBaseline.identity:editorManualIdentity(original.override);
  const explicitIdentity=saved.steamIdEdits>0||submittedFields.steamId!==saved.identityBaseline.steamId;
  const mayCarryIdentity=primaryChanged&&(explicitIdentity||!targetIdentity.steamId&&!targetIdentity.igdbId&&!targetIdentity.idCleared);
  const identityArgs={executable:game.primaryExecutable,editorExpectedIdentity:targetIdentity,
    ...(primaryChanged?{gameDirectory:game.gameDirectory}:{})};
  // A legacy clear marker takes precedence over stale identity fields on the old EXE.
  if(game.primaryExecutable&&game.override?.idCleared&&(primaryChanged?mayCarryIdentity:originalId||original.override?.idCleared!==true))
    add('clearManualSteamId',identityArgs);
  if(id&&(primaryChanged?mayCarryIdentity:id!==originalId||saved.steamIdEdits>0&&id!==targetIdentity.steamId))
    add('identifyOne',{...identityArgs,manualName:'',steamId:id});
  const manualArtwork=artworkOverride(game),artworkChanges={...saved.artworkChanged};
  const artworkBaseline=primaryChanged?targetBaseline.artwork:saved.artworkBaseline;
  if(primaryChanged)for(const type of ['cover','long','wallpaper']){
    if(saved.artworkChanged[type]||Object.keys(artworkBaseline.slots[type].rows).length)continue;
    const entry=manualArtwork[type],deleted=manualArtwork.artworkProtection?.[type]==='deleted';
    // Only carry explicit saved choices. Automatic previews remain automatic;
    // a missing old source must not block an unrelated primary correction.
    if(deleted||entry?.available!==false&&(entry?.portableFile||entry?.path||entry?.file))artworkChanges[type]=true;
  }
  const nativeCover=nativeCoverTarget(game),changedSlots=(missingPrimary?['cover','long']:['cover','long','wallpaper']).filter(type=>artworkChanges[type]);
  if(changedSlots.length&&(!missingPrimary||nativeCover)){
    const args=nativeCover||{executable:game.primaryExecutable,gameDirectory:game.gameDirectory};
    for(const type of changedSlots){
      const entry=manualArtwork[type],transferring=primaryChanged&&!saved.artworkChanged[type];
      const value=manualArtwork.artworkProtection?.[type]==='deleted'?'':transferring
        ?entry?.portableFile||entry?.path||entry?.file||''
        :entry?.path||entry?.file||entry?.portableFile||entry?.url||'';
      args[type+'Path']=value;args['clear'+type[0].toUpperCase()+type.slice(1)]=!value;
    }
    if(artworkBaseline){
      args.editorExpectedArtwork=Object.fromEntries(changedSlots.map(slot=>[slot,artworkBaseline.slots[slot]]));
      args.editorArtworkTargetAppId=artworkBaseline.appId;
    }
    operations.push({command:'saveArtworkOverride',arguments:args});
  }
  if(canConfigureEditLaunch(game)&&saved.bucketEdits&&
     (primaryChanged||saved.bucket!==saved.originalBucket||editorBucketNeedsAliasRepair(saved,saved.bucket))){
    const previous=normalizedUiPath(original.primaryExecutable);
    const rows=editorBucketRows(saved.bucketRows,key,new Set([previous,target]));
    add('setBucket',{gameDirectory:game.gameDirectory,bucket:saved.bucket,expectedPrimary:game.primaryExecutable,
      ...(primaryChanged?{editorPreviousPrimary:original.primaryExecutable||''}:{}),
      editorExpectedBucketRows:rows,editorExpectedBucket:editorBucketForRows(rows,key,target)});
  }else if(!primaryChanged&&saved.bucket!==saved.originalBucket)add('setBucket',{gameDirectory:game.gameDirectory,bucket:saved.bucket,
    editorExpectedBucket:saved.originalBucket,expectedPrimary:original.primaryExecutable||''});
  if(saved.launchEdits&&canConfigureEditLaunch(game)){
    const expected=primaryChanged?targetBaseline.launch:original.override?.launchConfiguration??null;
    if(expected===undefined){showNotice('候选主程序的启动配置有冲突，请重新打开这张卡片后再保存。',true,libraryNotice);return false;}
    add('saveLaunchConfiguration',{...editLaunchArgs(game),configuration:editorLaunchConfiguration(game),editorExpectedLaunch:expected});
  }
  if(!operations.length){
    const failed=editorSaveTasks.get(key);
    // An explicit unchanged save withdraws this draft's failed intent. It
    // cannot dismiss another draft or alter any running save/Steam request.
    if(failed?.phase==='failed'&&failed.draft===submitted){
      editorSaveTasks.delete(key);
      editSaveInFlight=[...editorSaveTasks.values()].some(item=>item.phase==='running');
      refreshCardOperationState();
    }
    return true;
  }
  const task={phase:'running',label:'正在保存，可返回后继续处理',draft:submitted,dataRoot};
  let feedback;
  if(withFeedback&&libraryEditorSaveFeedbackAvailable&&editorSaveFeedbackCurrent()&&dataRoot&&
     operations.every(editorSaveOperationVerifiable)){
    const intent={sequence:++libraryEditorSaveFeedbackSequence,draft:submitted,epoch:editPresentationEpoch,dataRoot,
      name:submittedFields.name,nameEdits:saved.nameEdits,launchEdits:saved.launchEdits,
      steamId:submittedFields.steamId,steamIdEdits:saved.steamIdEdits,bucketEdits:saved.bucketEdits,primaryEdits:saved.primaryEdits,artworkEdits:saved.artworkEdits};
    if(sendLibraryEditorSaveFeedback(intent.sequence,false))feedback=libraryEditorSaveFeedback=intent;
  }
  editorSaveTasks.set(key,task);editSaveInFlight=true;refreshCardOperationState();
  try{
    const next=await invoke('saveEditor',{operations,refreshNativeArtwork:Boolean(saved.artworkDirty&&isNativeSteamGame(game))});
    // Accepted work still completes after navigation. Only its original root
    // may consume the returned full snapshot or rebase an editor draft.
    if(dataRoot===normalizedUiPath(snapshot.dataRoot)&&(typeof next?.dataRoot!=='string'||normalizedUiPath(next.dataRoot)===dataRoot)){
      snapshot=preserveNewerEditorMedia(next);
      const refreshed=mergedGames().find(item=>keyFor(item)===key&&normalizedUiPath(item.primaryExecutable)===normalizedUiPath(game.primaryExecutable));
      confirmEditorSaveFeedback(feedback,next,operations,refreshed);
      if(refreshed)rebaseSavedEditor(submitted,saved,refreshed,submittedFields);
      if(operations.some(op=>op.command==='saveArtworkOverride')&&canUpdateEditSteamLaunch(refreshed)){
        showNotice('素材已保存到游戏库，尚未同步到 Steam。',false,libraryNotice);
        if(operations.some(op=>op.command==='saveArtworkOverride'&&['coverPath','longPath','wallpaperPath'].some(field=>op.arguments[field])))onArtworkSaved?.(refreshed);
      }
      if(saved.launchEdits&&refreshed&&keyFor(selectedActionGame||{})===key&&!editDraft?.launchEdits){
        const sync=next?.launchSave?.scriptSync;
        const launchSaveMessage={
          updated:'启动配置已保存，VBS 已更新。',
          current:'启动配置已保存，VBS 已是当前配置。',
          preserved:'启动配置已保存，原 VBS 已保留；新配置尚未应用到启动文件。'
        };
        editLaunchFeedback((launchSaveMessage[sync]||'启动配置已保存。')+' Steam 卡片未改写。');
      }
      renderCardOperationLibrary('editor-save-card-presentation');
    }
    return true;
  }catch(error){
    task.phase='failed';task.label='保存失败：'+(error?.message||String(error));
    if(dataRoot===normalizedUiPath(snapshot.dataRoot)&&libraryRenderAllowed())showError(error,libraryNotice);
    return false;
  }finally{
    if(libraryEditorSaveFeedback===feedback)libraryEditorSaveFeedback=null;
    if(editorSaveTasks.get(key)===task&&task.phase==='running')editorSaveTasks.delete(key);
    editSaveInFlight=[...editorSaveTasks.values()].some(item=>item.phase==='running');
    refreshCardOperationState();
  }
}
function setBucketOptions(value) { const select = $('#edit-bucket-select'); if (select) { select.value = value || 'auto'; refreshWorkspaceDropdown(select); } }
function closeEdit() {
  libraryPlaybackFeedback=null;
  libraryEditorSaveFeedback=null;
  librarySteamCardCommitFeedback=null;
  ++editPresentationEpoch;nativeArtworkRefreshOwner=null;editorArtworkRenderPending=false;
  closeSharedWallpaperPlayback(false);
  closeEditLaunchMenu(false);
  stopSharedWallpaperPreview();
  document.querySelectorAll('#edit-modal [data-controller-input]').forEach(finishControllerTextInput);
  cancelEditorBackgroundTasks();
  closeWorkspaceDropdown(false);
  closeArtworkActionMenu(false);
  const returnDirectory = editReturnCardDirectory || keyFor(selectedActionGame);
  $('#edit-modal').classList.add('hidden');
  $('#identity-search-modal')?.classList.add('hidden');
  identitySearchManualCandidate = null;
  $('#artwork-search-modal').classList.add('hidden');
  selectedActionGame = null;
  editDraft = null;
  artworkDraft = { cover: null, long: null, wallpaper: null, dirty: { cover: false, long: false, wallpaper: false } };
  editReturnCardDirectory = '';
  restoreEditReturnFocus(returnDirectory);
}
async function refreshSteamPlan() { try { snapshot = await invoke('plan', selectedTargetArguments()); renderEntry(); renderLibrary(); } catch (error) { showError(error, libraryNotice); } }
function steamAccountWriteWarning(result){return String(result?.steamAccountWriteWarning||result?.steamPlan?.accountReadWarning||'');}
const steamAddLabels={added:'已加入 Steam',existing:'原已在 Steam',updated:'已更新原 Steam 卡片',current:'原卡启动设置未变',failed:'启动文件未应用',skipped:'本次未加入',partial:'部分完成',unknown:'结果未确认'};
const steamAddStaticSlots={tall:'竖版封面',long:'横版封面',hero:'详情背景'};
function missingSteamStaticArtwork(row) {
  return Object.keys(steamAddStaticSlots).filter(slot=>row?.artwork?.[slot]?.present===false);
}
function describeSteamAdd(result, directories) {
  const receipt=steamCommitReceipts.get(result), keys=new Set(directories.map(normalizedUiPath).filter(Boolean));
  const accounts=receipt?.mode==='steam-library-add-commit-all-accounts' ? receipt.accountResults : receipt?[receipt]:[];
  const warning=String(result?.steamAccountWriteWarning||receipt?.accountReadWarning||'');
  const incomplete=Boolean(warning||receipt?.partialSteamAccounts||receipt?.displayAccountCompletionConfirmed===false);
  const errors=new Set(),missingExistingArtwork=new Map();
  const evidence=(Array.isArray(accounts)?accounts:[]).map(account=>{
    if(account?.mode!=='steam-library-add-commit'||!Array.isArray(account.items)||
      !(account.committed===true||account.committed===false&&account.reason==='nothing-ready-to-add'))return null;
    const confirmed=new Map();
    for(const item of account.items){
      const key=normalizedUiPath(item?.gameDirectory);
      if(!keys.has(key))continue;
      if(!item.launchError&&item.status==='already-in-steam'){
        const missing=missingSteamStaticArtwork(item);
        if(missing.length)missingExistingArtwork.set(key,new Set([...(missingExistingArtwork.get(key)||[]),...missing]));
      }
      if(item.launchError){confirmed.set(key,'failed');errors.add(String(item.launchError));}
      else if(account.committed===true&&item.launchUpdated===true)confirmed.set(key,'updated');
      else if(item.launchAlreadyCurrent===true)confirmed.set(key,'current');
      else if(account.committed===true&&item.status==='added-to-steam')confirmed.set(key,'added');
      else if(item.status==='already-in-steam')confirmed.set(key,'existing');
    }
    return confirmed;
  });
  const outcomes=new Map(),accountStates=new Map();
  for(const key of keys){
    const states=evidence.map(account=>account?account.get(key)||'skipped':'unknown');
    accountStates.set(key,states);
    const present=states.find(state=>state==='updated')||states.find(state=>state==='added')||states.find(state=>state==='current')||states.find(state=>state==='existing');
    const uncertain=incomplete||!states.length||states.includes('unknown');
    outcomes.set(key, present ? uncertain||states.includes('skipped')||states.includes('failed')?'partial':present
      : uncertain?'unknown':states.includes('failed')?'failed':'skipped');
  }
  return {outcomes,accountStates,warning,errors:[...errors],missingExistingArtwork};
}
function presentSteamAdd(result, directories, dataRoot, gameName = '', singleTask = null) {
  const {outcomes,accountStates,warning,errors,missingExistingArtwork}=describeSteamAdd(result,directories);
  const counts={added:0,existing:0,updated:0,current:0,failed:0,skipped:0,partial:0,unknown:0};
  for(const [key,outcome] of outcomes){
    ++counts[outcome];
    const task=steamCommitTasks.get(key);
    const settled={phase:outcome==='failed'?'failed':'completed',label:steamAddLabels[outcome],partialAccounts:outcome==='partial',error:outcome==='failed'?errors.join('\n'):''};
    if(singleTask)Object.assign(singleTask,settled);
    else if(!task?.awaitingReceipt)steamCommitTasks.set(key,{dataRoot,...settled});
  }
  let message;
  if(gameName){
    const key=outcomes.keys().next().value,states=accountStates.get(key)||[];
    message='“'+gameName+'”：'+steamAddLabels[outcomes.get(key)||'unknown']+'。';
    if(new Set(states).size>1){
      const details=[['added','新加入'],['updated','已更新'],['current','已是当前启动设置'],['existing','保留原卡']]
        .map(([state,label])=>[states.filter(value=>value===state).length,label])
        .filter(([count])=>count>0).map(([count,label])=>label+' '+count+' 个账户');
      if(details.length)message+='\n'+details.join('，')+'。';
    }
  }
  else{
    const parts=[['added','新加入'],['existing','原已在 Steam'],['updated','已更新'],['current','无需更新'],['failed','启动文件未应用'],['skipped','未加入'],['partial','部分完成'],['unknown','结果未确认']]
      .filter(([key])=>counts[key]>0).map(([key,label])=>label+' '+counts[key]+' 项');
    message=parts.length?'加入 Steam：'+parts.join('，')+'。':'加入 Steam 结果未确认。';
  }
  if(counts.unknown||!outcomes.size)message+='请刷新游戏库核对，勿直接重复加入。';
  if(missingExistingArtwork.size){
    const missing=missingExistingArtwork.get(outcomes.keys().next().value);
    const scope=gameName&&missing?`有 Steam 账户的原卡缺少${Object.entries(steamAddStaticSlots)
      .filter(([slot])=>missing.has(slot)).map(([,label])=>label).join('、')}`:`${missingExistingArtwork.size} 项原卡缺少静态素材`;
    message+=`\n${scope}。本次未补齐。可在编辑卡片中选择「同步 Steam 素材」。`;
  }
  if(warning)message+='\n'+warning;
  if(errors.length)message+='\n'+errors.join('\n');
  presentLibraryAction(()=>showSteamAddNotice(message,Boolean(warning||counts.failed||counts.skipped||counts.partial||counts.unknown||!outcomes.size),dataRoot), 'steam-commit-notice-presentation');
  return {outcomes,accountStates};
}
async function runBusy(command, title, detail, args = {}, success = '', onSnapshot, gameRemovalFeedback, steamCommitFeedback, submit = bindWorkspaceActionInvoke()) {
  const context = captureSteamActionContext(), owner = { kind: 'command', context };
  if (steamCommitFeedback && librarySteamCardCommitFeedback === steamCommitFeedback) steamCommitFeedback.busyOwner = owner;
  const artworkReturn = command === 'refreshSteamArtwork' && activeWorkspaceModal() === $('#edit-modal')
    ? { context, epoch: editPresentationEpoch, page: librarySidebarState()?.page, tab: activeTab } : null;
  const combinedSteamRemoval = command==='removeGame'&&args.removeSteamShortcut===true;
  const scanRootOperation=command==='addRoot'?'add':command==='removeRoot'?'remove':null;
  let scanRootCommitted=false;
  let manualGameCommitted=false;
  const current = () => busyOwner === owner && steamActionContextCurrent(context);
  const matches = result => typeof result?.dataRoot !== 'string' || normalizedUiPath(result.dataRoot) === context.dataRoot;
  const present = action => { try { action(); } catch (error) { silentRenderPending = true; reportUiError('busy-command-presentation', error, { command }); } };
  if((command==='removeGame'||command==='deleteFromSteam')&&gameRemovalFeedback&&libraryGameRemovalFeedback===gameRemovalFeedback&&
     gameRemovalFeedback.current()&&libraryRenderAllowed()){
    gameRemovalFeedback.owner=owner;
    args={...args,feedbackSequence:gameRemovalFeedback.sequence};
  }
  clearNotice();setBusy(true, title, detail, owner);
  try {
    let result = await submit(command, args);
    if(scanRootOperation){
      if(!current())return false;
      const receipt=result?.scanRootChange;
      if(typeof result?.dataRoot!=='string'||!result.dataRoot||!admitWorkspaceActionReply(context,result)||
         receipt?.operation!==scanRootOperation||normalizedUiPath(receipt.path)!==normalizedUiPath(args.path)||
         typeof receipt.changed!=='boolean'||!Array.isArray(receipt.roots)||receipt.roots.some(path=>typeof path!=='string')||
         typeof receipt.explicitlyCleared!=='boolean'||(receipt.changed&&receipt.explicitlyCleared!==(receipt.roots.length===0))||
         receipt.roots.some(path=>normalizedUiPath(path)===normalizedUiPath(args.path))!==(scanRootOperation==='add'))
        throw new Error('无法确认当前游戏库的扫描目录变更，请刷新核对。');
      scanRootCommitted=receipt.changed;
      ++silentSteamReconcileRevision;
      snapshot={...snapshot,config:{...snapshot.config,roots:receipt.roots,scanRootsExplicitlyCleared:receipt.explicitlyCleared}};
      if(onSnapshot)present(()=>onSnapshot(result));
      if(libraryRenderAllowed())present(renderRoots);else silentRenderPending=true;
      if(!scanRootCommitted){
        showNotice(scanRootOperation==='add'?'此目录已在扫描列表中。':'此目录已不在扫描列表中。',false,libraryNotice);
        return true;
      }
      if(cancelInFlight)throw new Error('TASK_CANCELLED');
      setBusy(true,'正在更新游戏库',detail,owner);
      result=await submit('rescanChangedRoots');
      if(current()&&(!matches(result)||result?.readOnly===true))throw new Error('扫描结果不属于当前游戏库。');
      if(current())++silentSteamReconcileRevision;
      onSnapshot=null;
    }
    if(command==='addGame'){
      if(!current())return false;
      const receipt=result?.manualGameChange;
      if(typeof result?.dataRoot!=='string'||!result.dataRoot||!admitWorkspaceActionReply(context,result)||
         normalizedUiPath(receipt?.dataRoot)!==context.dataRoot||normalizedUiPath(result.path)!==normalizedUiPath(args.path)||
         receipt?.schemaVersion!==1||receipt.operation!=='add'||typeof receipt.changed!=='boolean'||
         typeof receipt.gameDirectory!=='string'||!receipt.gameDirectory||typeof receipt.executable!=='string'||
         normalizedUiPath(receipt.executable)!==normalizedUiPath(args.path))
        throw new Error('无法确认当前游戏库的手动添加结果，请刷新核对。');
      if(!receipt.changed){showNotice('此游戏及主程序已保存。',false,libraryNotice);return true;}
      manualGameCommitted=true;
      ++silentSteamReconcileRevision;
      if(onSnapshot)present(()=>onSnapshot(result));
      onSnapshot=null;
      if(cancelInFlight)throw new Error('TASK_CANCELLED');
      setBusy(true,'正在更新游戏库',detail,owner);
      result=await submit('rescanManualGame');
      if(current()&&(typeof result?.dataRoot!=='string'||!matches(result)||result?.readOnly===true))throw new Error('扫描结果不属于当前游戏库。');
      if(current())++silentSteamReconcileRevision;
    }
    if (command === 'commit' && current() && matches(result)) present(() => {
      const intent = librarySteamCardCommitFeedback;
      if (intent?.busyOwner === owner && !cancelInFlight && steamCardCommitInputCurrent(intent) &&
          normalizedUiPath(result.dataRoot) === context.dataRoot && steamCardCommitConfirmed(result, intent, false)) {
        librarySteamCardCommitFeedback = null;
        libraryInteractionMessage('librarySteamCardCommitFeedback', { sequence: intent.sequence, committed: true });
      }
      presentSteamAdd(result, args.selectedGameDirectories || [], context.dataRoot);
      refreshCardOperationState();
    });
    if (current() && matches(result)) present(() => {
      const removalNeedsReadback=combinedSteamRemoval&&(result.readOnly===true||result.steamWriteViewUnavailable===true||
        result.steamRemovalViewStale===true||result.steamPlanCacheOnly===true||result.steamPlanError!=null);
      if (command === 'closeSteam') {
        if(steamCommitFeedback?.statusCurrent && !cancelInFlight && result?.closed===true && result.steamRunning===false)
          finishSteamRuntimeFeedback(steamCommitFeedback);
        applySteamRuntimeState(result);
      }
      else {
        if(command==='deleteFromSteam'||command==='refreshSteamArtwork'||combinedSteamRemoval){
          // A read sent before the write can arrive after its receipt.
          ++silentSteamReconcileRevision;
          const deferRender=!libraryRenderAllowed();
          applyLibrarySnapshot(removalNeedsReadback?{...result,steamPlanReadPending:true}:result,{deferRender,normalized:true});
          if(deferRender)silentRenderPending=true;
          if(onSnapshot)onSnapshot(result);
        } else {
          snapshot = preserveNewerEditorMedia(result);
          if (onSnapshot) onSnapshot(result);
          if (libraryRenderAllowed()) { renderEntry();if (!$('#library-view').classList.contains('hidden')) renderLibrary(); }
          else silentRenderPending = true;
        }
      }
      if (success && command !== 'commit') {
        const warning = ['deleteFromSteam','refreshSteamArtwork'].includes(command) ? steamAccountWriteWarning(result) : '';
        const repaired = result?.steamArtworkFilesRepaired;
        const partial = result?.steamArtworkPartial === true;
        if (command === 'refreshSteamArtwork') {
          const incomplete = Boolean(warning || partial || result?.steamArtworkCoverageIncomplete === true || result?.steamArtworkViewStale === true);
          const alreadyCurrent = repaired === 0 && result?.steamArtworkAlreadyCurrent === true && !incomplete;
          const headline = repaired > 0 ? incomplete
            ? `已写入并校验 ${repaired} 个素材文件${partial ? '，部分账户未完成' : ''}。`
            : success : alreadyCurrent ? 'Steam 卡片素材已是当前状态，无需写入。' : '';
          const message = [headline, warning].filter(Boolean).join('\n') || '没有确认写入新的 Steam 素材。';
          const confirmedWithStaleView = repaired > 0 && result.steamArtworkWriteConfirmed === true && !partial &&
            result.steamArtworkCoverageIncomplete !== true && (result.steamArtworkViewStale === true || result.steamWriteViewUnavailable === true);
          if (confirmedWithStaleView) showSteamAddNotice(message, false, context.dataRoot, 'Steam 素材已写入', artworkReturn);
          else showSteamArtworkNotice(message, incomplete || !(repaired > 0 || alreadyCurrent), context.dataRoot, artworkReturn);
          if(result.steamArtworkViewStale===true||result.steamWriteViewUnavailable===true)scheduleSilentRefresh({advisory:true,steamPlan:true});
        } else {
          const headline=command==='deleteFromSteam'&&result.steamRemovalPartial===true?'仅已读取的 Steam 账户完成处理，本地记录保留。':
            command==='deleteFromSteam'&&result.steamRemovalViewStale?'Steam 删卡回执已确认，本地记录保留。':success;
          const message=[headline, warning].filter(Boolean).join('\n');
          if(removalNeedsReadback){
            showSteamRemovalNotice('Steam 快捷方式和本地记录已删除，列表暂未更新。请刷新核对，无需再次删除。',true,context.dataRoot);
            scheduleSilentRefresh({advisory:true,steamPlan:true});
          }else if(command==='deleteFromSteam'){
            const stale=result.steamRemovalViewStale===true;
            showSteamRemovalNotice(message,Boolean(warning)||stale,context.dataRoot);
            if(stale)scheduleSilentRefresh({advisory:true,steamPlan:true});
          }else showNotice(message,Boolean(warning),$('#library-view').classList.contains('hidden')?notice:libraryNotice);
        }
      }
    });
    return true;
  } catch (error) {
    if (!current()) return false;
    const text = error?.message || String(error), cancelled = text.includes('TASK_CANCELLED') || text.includes('ERROR_CANCELLED');
    if(scanRootCommitted||manualGameCommitted){
      const written=manualGameCommitted?'游戏配置已保存':scanRootOperation==='add'?'扫描目录已保存':'扫描目录已移除';
      present(()=>showNotice(`${written}；${cancelled?'重扫已取消':'重扫未完成'}，可手动扫描更新列表。${cancelled?'':'\n'+text}`,true,libraryNotice));
      return false;
    }
    const steamRemoval=command==='deleteFromSteam'||combinedSteamRemoval;
    if(steamRemoval||command==='refreshSteamArtwork') present(()=>{
      // A failed or cancelled response may follow a completed account write.
      // A cached `state` reply cannot confirm the resulting membership.
      ++silentSteamReconcileRevision;
      const deferRender=!libraryRenderAllowed();
      applyLibrarySnapshot({...snapshot,steamPlanReadPending:true},{normalized:true,deferRender,preserveWaiting:true});
      if(deferRender)silentRenderPending=true;
      scheduleSilentRefresh({advisory:true,steamPlan:true});
    });
    if (cancelled) present(() => {
      if (command === 'commit') showSteamAddNotice('已取消加入 Steam。', false, context.dataRoot);
      else if (command === 'refreshSteamArtwork') showSteamArtworkNotice('已取消素材同步。', true, context.dataRoot, artworkReturn);
      else if (steamRemoval) showSteamRemovalNotice('移出操作已取消，请刷新核对 Steam 状态。',true,context.dataRoot);
      else showNotice(/搜索游戏|搜索候选|识别真实游戏/.test(title) ? '已取消搜索，返回当前游戏。' : '已取消当前任务。', false, $('#library-view').classList.contains('hidden') ? notice : libraryNotice);
      if (searchReturnToEdit && selectedActionGame) { searchReturnToEdit = false;$('#identity-search-modal')?.classList.add('hidden');openEdit(selectedActionGame); }
    });
    else {
      if (command==='commit') {
        try {
          const next = await invoke('state');
          if (current() && matches(next)) present(() => applyLibrarySnapshot(next, { deferRender: !libraryRenderAllowed() }));
        } catch (refreshError) { reportUiError('refresh-after-steam-write-error', refreshError, { command }); }
      }
      if (current()) present(() => {
        if (command === 'commit') showSteamAddNotice(text, true, context.dataRoot);
        else if (command === 'refreshSteamArtwork') showSteamArtworkNotice(text, true, context.dataRoot, artworkReturn);
        else if (steamRemoval) showSteamRemovalNotice(text,true,context.dataRoot);
        else showError(error, $('#library-view').classList.contains('hidden') ? notice : libraryNotice);
      });
    }
    return false;
  } finally {
    if (busyOwner === owner) {
      cancelInFlight=false;
      present(()=>{
        setBusy(false,undefined,undefined,owner);
        if(scanRootOperation&&steamActionContextCurrent(context))ensureLibraryFocus();
      });
    }
  }
}
function manualRefreshInputCurrent(intent) {
  return busyOwner === intent.owner && activeWorkspaceModal() === busy && !workspaceDropdownCurrent(openWorkspaceDropdownState) &&
    steamActionContextCurrent(intent.owner.context) && libraryRenderAllowed() && librarySidebarState()?.page === intent.page &&
    activeTab === intent.tab && !$('#library-view').classList.contains('hidden');
}
async function startNonBlockingRefresh(target, withFeedback = false) {
  if (!workspaceInputTarget(target) || activeWorkspaceModal() || workspaceDropdownCurrent(openWorkspaceDropdownState) ||
      !libraryRenderAllowed() || (librarySidebarState() && librarySidebarState().page !== 'library')) return;
  if (['starting', 'queued', 'running'].includes(manualRefreshProgress.phase) && (!manualRefreshOwner || steamActionContextCurrent(manualRefreshOwner))) return;
  const context = captureSteamActionContext();manualRefreshOwner = context;
  clearNotice();
  const starting = { phase: 'starting', current: 0, total: 0, round: 1, roundLabel: '第一轮', roundCurrent: 0, roundTotal: 0 };
  manualRefreshProgress = starting;
  renderArtworkRefreshControl();
  const owner = { kind: 'scrape', context };
  let intent;
  if (withFeedback && context.dataRoot) {
    const sequence = ++manualScanFeedbackSequence;
    if (libraryInteractionMessage('libraryManualScanFeedback', { sequence, committed: false }))
      manualRefreshFeedback = intent = { sequence, owner, page: librarySidebarState()?.page, tab: activeTab };
  }
  setBusy(true, '正在启动手动刷新', '识别将在后台合并执行，页面保持可操作。', owner);
  try {
    const next = await invoke('prepare');
    if (intent && manualRefreshFeedback === intent && manualRefreshOwner === context && manualRefreshInputCurrent(intent) &&
        !cancelInFlight && manualDispatchReceiptRoots.get(next) === context.dataRoot) {
      manualRefreshFeedback = null;
      libraryInteractionMessage('libraryManualScanFeedback', { sequence: intent.sequence, committed: true });
    }
    // Progress and completion can arrive while Host is still building the
    // prepare reply. That reply must not roll back a newer progress event.
    if (manualRefreshOwner !== context || manualRefreshProgress !== starting) return;
    if (!admitWorkspaceActionReply(context, next)) {
      if (steamActionContextCurrent(context)) throw new Error('刷新结果不属于当前游戏库，已保留当前列表。');
      return;
    }
    snapshot = preserveNewerEditorMedia(next);
    const request = snapshot?.scrapeRequest || {};
    manualRefreshProgress = { phase: request.queued ? 'queued' : 'starting', current: 0, total: Number(request.total || snapshot?.scrape?.total || 0), round: 1, roundLabel: '第一轮', roundCurrent: 0, roundTotal: Number(snapshot?.scrape?.roundTotal || request.total || 0) };
    presentLibraryAction(() => {
      if (libraryRenderAllowed()) { renderArtworkRefreshControl();renderEntry();if (!$('#library-view').classList.contains('hidden')) renderLibrary(); }
      else silentRenderPending = true;
      showNotice('手动刷新已启动，完成后自动更新页面。', false, libraryNotice);
    }, 'manual-refresh-presentation');
  } catch (error) {
    if (manualRefreshOwner !== context || manualRefreshProgress !== starting || !steamActionContextCurrent(context)) return;
    manualRefreshProgress = { phase: 'failed', current: 0, total: 0, round: 1, roundLabel: '第一轮', roundCurrent: 0, roundTotal: 0 };
    presentLibraryAction(() => { renderArtworkRefreshControl();showError(error, libraryNotice); }, 'manual-refresh-error-presentation');
  } finally {
    if (intent && manualRefreshFeedback === intent) manualRefreshFeedback = null;
    if (busyOwner === owner) { cancelInFlight = false;setBusy(false, undefined, undefined, owner); }
  }
}
async function openLibraryView() {
  if (libraryOpenOwner && steamActionContextCurrent(libraryOpenOwner)) return;
  const context = captureSteamActionContext();libraryOpenOwner = context;
  clearNotice();
  try {
    const next = await invoke('openLibrary');
    if (libraryOpenOwner !== context) return;
    if (!admitWorkspaceActionReply(context, next)) {
      if (steamActionContextCurrent(context)) throw new Error('游戏库返回了其他目录的数据，已保留当前列表。');
      return;
    }
    snapshot = preserveNewerEditorMedia(next);
    presentLibraryAction(() => {
      $('#entry-view').classList.add('hidden');$('#library-view').classList.remove('hidden');
      if (libraryRenderAllowed()) { renderEntry();renderLibrary();scheduleLibraryFocusRepair(); } else silentRenderPending = true;
      clearNotice(libraryNotice);
    }, 'open-library-presentation');
    void refreshSteamAccountDiscovery();
  } catch (error) {
    if (libraryOpenOwner === context && steamActionContextCurrent(context)) showError(error, libraryNotice);
  } finally { if (libraryOpenOwner === context) libraryOpenOwner = null; }
}

$('#busy-cancel').addEventListener('click', cancelActiveTask);
$('#open-library-button').addEventListener('click', openLibraryView);
$('#back-entry-button').addEventListener('click', () => { retireSteamRuntimeFeedback(); closeEdit(); invoke('closeWorkspace').catch(error => showError(error, libraryNotice)); });
$('#refresh-artwork-button').addEventListener('click', event => startNonBlockingRefresh(event.currentTarget, workspaceTouchFeedback(event, event.currentTarget)));
$('#page-select-all').addEventListener('click', event => applyLibrarySelection(event, () => setPageSelection('all')));
$('#page-invert-selection').addEventListener('click', event => applyLibrarySelection(event, () => setPageSelection('invert')));
$('#directory-settings-toggle').addEventListener('click', event => { if(librarySidebarState()){librarySidebarPageClick('sources',event,event.currentTarget);return;}const panel = $('#directory-settings-panel'); if (!panel) return; const open = panel.classList.toggle('hidden') === false; if (open) closeLibraryMenuPanels('directory-settings-panel'); $('#directory-settings-toggle').setAttribute('aria-expanded', String(open)); });
$('#manual-game-settings-toggle').addEventListener('click', event => { if(librarySidebarState()){librarySidebarPageClick('manual',event,event.currentTarget);return;}const panel = $('#manual-game-panel'); if (!panel) return; const open = panel.classList.toggle('hidden') === false; if (open) closeLibraryMenuPanels('manual-game-panel'); $('#manual-game-settings-toggle').setAttribute('aria-expanded', String(open)); });
function retireLibraryPathPicker() {
  if (libraryPathPickerOwner) libraryPathPickerOwner.retired = true;
}
function startLibraryPathPicker(target, feedback) {
  return target.id==='pick-root-button'
    ? pickAndAddLibraryPath(target,'sources','pickDirectory','addRoot','正在添加扫描目录','扫描目录已保存。',feedback)
    : pickAndAddLibraryPath(target,'manual','pickExecutable','addGame','正在手动加入游戏','游戏已加入，自动规则不会覆盖。',feedback);
}
async function pickAndAddLibraryPath(target, page, command, addCommand, busyTitle, successMessage, feedback, epicLocation) {
  const available = () => librarySidebarState()?.page === page && !document.hidden && snapshot.readOnly !== true &&
    workspaceInputTarget(target) && !activeWorkspaceModal() && !workspaceDropdownCurrent(openWorkspaceDropdownState);
  if (libraryPathPickerOwner || !available()) return;
  const owner = {context:captureSteamActionContext(),retired:false,picking:true};
  libraryPathPickerOwner = owner;
  const current = () => libraryPathPickerOwner === owner && !owner.retired && steamActionContextCurrent(owner.context) && available();
  try {
    const keyFeedback=Boolean(feedback&&owner.context.dataRoot&&libraryInteractionFeedbackAvailable&&libraryRenderAllowed());
    const result = await invoke(command,epicLocation ? {epicLocation} : keyFeedback?{keyFeedback:true}:{});
    if (!current() || result?.cancelled !== false || typeof result.path !== 'string' || !result.path.trim()) return;
    const submit = bindWorkspacePickerInvoke(result);
    owner.picking = false;
    const pickerFeedbackToken=keyFeedback&&typeof result.pickerFeedbackToken==='string'&&/^[1-9][0-9]{0,19}$/.test(result.pickerFeedbackToken)
      ? result.pickerFeedbackToken : null;
    const args=pickerFeedbackToken?{path:result.path,pickerFeedbackToken}:{path:result.path};
    return await runBusy(addCommand,busyTitle,result.path,args,successMessage,reply=>{
      if(!pickerFeedbackToken||libraryPathPickerOwner!==owner||owner.retired||cancelInFlight||!libraryRenderAllowed()||
         activeWorkspaceModal()!==busy||!steamActionContextCurrent(owner.context)||librarySidebarState()?.page!==page||
         normalizedUiPath(reply.dataRoot)!==owner.context.dataRoot)return;
      if((addCommand==='addRoot'?reply.scanRootChange:reply.manualGameChange)?.changed===true)
        libraryInteractionMessage('libraryPathWriteFeedback',{pickerFeedbackToken});
    },undefined,undefined,submit);
  } catch (error) { if (current()) showError(error, libraryNotice); }
  finally { if (libraryPathPickerOwner === owner) libraryPathPickerOwner = null; }
}
const scanLibraryButton = document.createElement('button');
scanLibraryButton.id = 'scan-library-button';
scanLibraryButton.type = 'button';
scanLibraryButton.className = 'button steam menu-panel-action';
scanLibraryButton.textContent = libraryText('扫描游戏库');
$('#pick-root-button')?.before(scanLibraryButton);
let scanLibraryRequestInFlight = false;
let manualScanFeedback = null, manualScanFeedbackSequence = 0;
function syncLibraryScanControl() {
  scanLibraryButton.disabled = Boolean(scanLibraryRequestInFlight && steamActionContextCurrent(scanLibraryRequestInFlight));
}
async function startManualLibraryScan(target, withFeedback) {
  if (librarySidebarState()?.page !== 'sources' || !workspaceInputTarget(target) || activeWorkspaceModal() ||
      workspaceDropdownCurrent(openWorkspaceDropdownState)) return;
  if (scanLibraryRequestInFlight && steamActionContextCurrent(scanLibraryRequestInFlight)) return;
  const context = captureSteamActionContext();scanLibraryRequestInFlight = context;syncLibraryScanControl();
  let intent = null;
  if (withFeedback && libraryRenderAllowed() && context.dataRoot && libraryInteractionFeedbackAvailable) {
    const sequence = ++manualScanFeedbackSequence;
    if (libraryInteractionMessage('libraryManualScanFeedback',{sequence,committed:false})) manualScanFeedback = intent = {sequence,dataRoot:context.dataRoot};
  }
  showNotice('正在扫描游戏库；页面保持可操作。', false, libraryNotice);
  try {
    const next = await invoke('scan');
    if (scanLibraryRequestInFlight !== context) return;
    if (!admitWorkspaceActionReply(context, next)) {
      if (steamActionContextCurrent(context)) throw new Error('扫描结果不属于当前游戏库，已保留当前列表。');
      return;
    }
    if (intent && manualScanFeedback === intent && libraryRenderAllowed() && !activeWorkspaceModal() &&
        !workspaceDropdownCurrent(openWorkspaceDropdownState) && manualDispatchReceiptRoots.get(next) === intent.dataRoot)
      libraryInteractionMessage('libraryManualScanFeedback',{sequence:intent.sequence,committed:true});
    snapshot = preserveNewerEditorMedia(next);
    presentLibraryAction(() => { if (libraryRenderAllowed()) { renderEntry();renderLibrary(); } else silentRenderPending = true; }, 'scan-library-presentation');
    void refreshSteamAccountDiscovery(true);
  } catch (error) { if (scanLibraryRequestInFlight === context && steamActionContextCurrent(context)) showError(error, libraryNotice); }
  finally {
    if (manualScanFeedback === intent) manualScanFeedback = null;
    if (scanLibraryRequestInFlight === context) { scanLibraryRequestInFlight = false;syncLibraryScanControl(); }
  }
}
scanLibraryButton.addEventListener('click', event => startManualLibraryScan(scanLibraryButton,workspaceTouchFeedback(event,scanLibraryButton)));
for(const target of [$('#pick-root-button'),$('#pick-game-button')])
  target.addEventListener('click',event=>startLibraryPathPicker(target,workspaceTouchFeedback(event,target)));
const steamAddNotices = [];
let steamAddNoticeReturnFocus = null;
let steamAddNoticeArtworkReturn = null;
function showSteamAddNotice(message, error = false, dataRoot = normalizedUiPath(snapshot.dataRoot), title = error ? '加入 Steam 未完成' : '加入 Steam', artworkReturn = null) {
  if (dataRoot !== normalizedUiPath(snapshot.dataRoot)) return;
  steamAddNotices.push({ message: String(message), title, dataRoot, artworkReturn });
  presentSteamAddNotice();
}
function showSteamArtworkNotice(message, error, dataRoot, artworkReturn) {
  showSteamAddNotice(message, error, dataRoot, error ? 'Steam 素材同步未完成' : 'Steam 素材同步', artworkReturn);
}
function showSteamRemovalNotice(message, incomplete, dataRoot) {
  showSteamAddNotice(message,incomplete,dataRoot,incomplete?'移出 Steam：请核对':'已移出 Steam');
}
function steamDecisionVisible() {
  return Boolean($('#confirm-modal:not(.hidden),#steam-commit-modal:not(.hidden),#steam-delete-modal:not(.hidden)'));
}
function presentSteamAddNotice() {
  const modal = $('#steam-add-notice-modal');
  if (!libraryRenderAllowed() || !busy.classList.contains('hidden') || steamDecisionVisible() || steamActionContextCurrent(steamCommitConfirmationPreflight) || !modal.classList.contains('hidden')) return;
  while (steamAddNotices.length && steamAddNotices[0].dataRoot !== normalizedUiPath(snapshot.dataRoot)) steamAddNotices.shift();
  const next = steamAddNotices.shift();
  if (!next) return;
  closeWorkspaceDropdown(false);
  steamAddNoticeReturnFocus = document.activeElement;
  steamAddNoticeArtworkReturn = next.artworkReturn
    ? { ...next.artworkReturn, coveredLayer: activeWorkspaceModal() } : null;
  $('#steam-add-notice-title').textContent = libraryText(next.title);
  $('#steam-add-notice-message').textContent = libraryText(next.message);
  modal.classList.remove('hidden');
  focusWorkspaceElement($('#steam-add-notice-confirm'));
}
function closeSteamAddNotice() {
  const modal = $('#steam-add-notice-modal');
  const artwork = steamAddNoticeArtworkReturn;
  if (artwork && activeWorkspaceModal() !== modal) return;
  const hadFocus = modal.contains(document.activeElement) || document.activeElement === document.body;
  modal.classList.add('hidden');
  const trigger = steamAddNoticeReturnFocus;
  steamAddNoticeReturnFocus = null;
  steamAddNoticeArtworkReturn = null;
  if (artwork) {
    const editor = $('#edit-modal');
    if (hadFocus && libraryRenderAllowed() && artwork.coveredLayer === editor && activeWorkspaceModal() === editor &&
        steamActionContextCurrent(artwork.context) && artwork.epoch === editPresentationEpoch &&
        artwork.page === librarySidebarState()?.page && artwork.tab === activeTab) {
      // The worker can leave repair disabled while its Steam plan is read back.
      const valid = target => target?.closest('.modal') === editor && workspaceInputTarget(target);
      const target = [trigger, $('#artwork-long-preview'), $('#edit-back-button')].find(valid);
      if (target) focusWorkspaceElement(target);
    }
  } else {
    const fallback = $('#edit-modal').classList.contains('hidden') ? $('#commit-button') : $('#edit-add-to-steam');
    if (trigger?.matches?.('button,input,select,textarea,[tabindex]') && isVisuallyPresent(trigger)) focusWorkspaceElement(trigger);
    else if (!fallback.disabled) focusWorkspaceElement(fallback);
  }
  presentSteamAddNotice();
  presentQueuedConfirmations();
}
$('#steam-add-notice-close').addEventListener('click', closeSteamAddNotice);
$('#steam-add-notice-confirm').addEventListener('click', closeSteamAddNotice);
async function closeSteamOnly(expectedClient, statusFeedback, submit = bindWorkspaceActionInvoke()) {
  const steamClient = captureSteamClient({ steamClient: expectedClient });
  if (!steamClient || !steamClientCurrent(steamClient)) {
    showNotice('Steam 实例或电源状态已变化，请重新确认关闭。', true, libraryNotice);
    return false;
  }
  const context = captureSteamActionContext();
  const submitted = await runBusy('closeSteam', '正在关闭 Steam', '正在请求 Steam 保存数据并温和退出。',
    { steamClient }, '已提交 Steam 温和退出请求；请以当前运行状态为准。', undefined, undefined, statusFeedback, submit);
  if (steamActionContextCurrent(context)) await refreshSteamRuntimeState(true);
  return submitted;
}
function captureSteamActionContext() {
  return { dataRoot: normalizedUiPath(snapshot.dataRoot), epoch: silentRefreshEpoch };
}
function steamActionContextCurrent(context) {
  return Boolean(context && !silentRefreshClosed && context.epoch === silentRefreshEpoch && context.dataRoot === normalizedUiPath(snapshot.dataRoot));
}
function admitWorkspaceActionReply(context, result) {
  if (!context || silentRefreshClosed || context.epoch !== silentRefreshEpoch) return false;
  const currentRoot = normalizedUiPath(snapshot.dataRoot), hasRoot = typeof result?.dataRoot === 'string';
  const nextRoot = hasRoot ? normalizedUiPath(result.dataRoot) : currentRoot;
  if (context.dataRoot ? context.dataRoot !== currentRoot || hasRoot && nextRoot !== context.dataRoot : currentRoot && hasRoot && nextRoot !== currentRoot) return false;
  // The initial cached open can establish the first root. It can also follow
  // a matching startup reply, but cannot borrow a contradictory known root.
  if (!context.dataRoot) context.dataRoot = nextRoot || currentRoot;
  return true;
}
function presentLibraryAction(action, diagnostic) {
  try { action(); } catch (error) { silentRenderPending = true;reportUiError(diagnostic, error); }
}
function closeSteamCommit() {
  $('#steam-commit-modal').classList.add('hidden');
  pendingSteamCommitArguments = null;
  const trigger = $('#edit-modal').classList.contains('hidden') ? $('#commit-button') : $('#edit-add-to-steam');
  if (!trigger.disabled) focusWorkspaceElement(trigger);
  queueMicrotask(presentQueuedConfirmations);
}
function presentPendingSteamCommit() {
  const request=pendingSteamCommitArguments;
  if(!request||!libraryRenderAllowed()||!busy.classList.contains('hidden')||steamDecisionVisible()||steamActionContextCurrent(steamCommitConfirmationPreflight)||!$('#steam-add-notice-modal').classList.contains('hidden'))return;
  if(!request.current()){pendingSteamCommitArguments=null;return;}
  if(activeWorkspaceModal()||workspaceDropdownCurrent(openWorkspaceDropdownState))return;
  $('#commit-summary').textContent = libraryText('将把 '+request.target.selectedGameDirectories.length+' 个已选中项目同步到全部 Steam 大屏用户。');
  $('#commit-target').textContent = libraryText('目标：所有已发现的 Steam 用户（逐账户事务写入）');
  $('#steam-commit-modal').classList.remove('hidden');
  focusModalItem($('#steam-commit-modal'));
}
function batchSteamCommitPrimaries(directories) {
  const wanted = new Set(directories.map(normalizedUiPath)), primaries = new Map();
  for (const game of mergedGames()) {
    const key = keyFor(game);
    if (!wanted.has(key)) continue;
    const primary = normalizedUiPath(game.primaryExecutable);
    if (!primary || primaries.has(key) || isNativeSteamGame(game) || !pageSelectable(game) || !librarySidebarMatches(game)) return null;
    primaries.set(key, primary);
  }
  return primaries.size === directories.length ? primaries : null;
}
async function requestSteamCommit() {
  const workspaceActionPowerAtRequest = workspaceActionPower;
  const submit = bindWorkspaceActionInvoke();
  if (steamActionContextCurrent(steamCommitRequestInFlight)||steamActionContextCurrent(pendingSteamCommitArguments?.context)||steamActionContextCurrent(steamCommitConfirmationPreflight)||!$('#steam-commit-modal').classList.contains('hidden')) return;
  if (!libraryRenderAllowed() || activeWorkspaceModal() || workspaceDropdownCurrent(openWorkspaceDropdownState) ||
      !workspaceInputTarget($('#commit-button'))) return;
  // Capture the exact selection and page before any asynchronous preflight.
  const target = selectedTargetArguments(), context = captureSteamActionContext();
  const page = librarySidebarState()?.page, tab = activeTab;
  const primaries = batchSteamCommitPrimaries(target.selectedGameDirectories);
  const samePage = () => steamActionContextCurrent(context) && page === librarySidebarState()?.page && tab === activeTab &&
    !$('#commit-button').closest('.hidden');
  const current = () => {
    if (!samePage() || !primaries) return false;
    const selected = batchSteamCommitPrimaries(selectedCommitDirectories());
    return selected?.size === primaries.size && [...primaries].every(([key, primary]) => selected.get(key) === primary);
  };
  const count = target.selectedGameDirectories.length;
  if (!count) return showSteamAddNotice('当前页面没有已选中的项目。', true);
  steamCommitRequestInFlight = context;
  try {
    const preflight = await submit('steamCommitPreflight');
    if (!current() || !libraryRenderAllowed() || activeWorkspaceModal() || workspaceDropdownCurrent(openWorkspaceDropdownState)) return;
    applySteamRuntimeState(preflight);
    if (preflight?.steamRunning === true) {
      const steamClient = captureSteamClient(preflight);
      if (!steamClient) throw new Error('无法确认 Steam 实例身份，未请求关闭或写入，请重新检测。');
      const accepted = await askConfirm('Steam 正在运行',
        'Steam 正在运行，确认后只请求 Steam 温和退出，不会启动游戏；关闭完成后请再次点击加入按钮。',
        '关闭 Steam', { current: () => current() && steamClientCurrent(steamClient) });
      if (accepted && current()) await closeSteamOnly(steamClient, undefined, submit);
      return;
    }
    if (preflight?.steamRunning !== false) throw new Error('无法确认 Steam 是否已关闭，未写入，请重新检测。');
    pendingSteamCommitArguments = { target, context, primaries, samePage, current,
      submit: workspaceActionPowerAtRequest ? submit : undefined };
    presentPendingSteamCommit();
  } catch (error) { if (steamActionContextCurrent(context)) showSteamAddNotice(error?.message || String(error), true, context.dataRoot); }
  finally { if (steamCommitRequestInFlight === context) steamCommitRequestInFlight = false; }
}
$('#commit-button').addEventListener('click', () => requestSteamCommit());
function steamCardCommitInputCurrent(intent) {
  if(intent.artworkCurrent)return intent.artworkCurrent();
  if(intent.batchCurrent)return intent.batchCurrent();
  if(intent.statusCurrent)return intent.statusCurrent();
  return steamActionContextCurrent(intent.context)&&editPresentationEpoch===intent.epoch&&editDraft===intent.draft&&
    keyFor(selectedActionGame)===intent.key&&normalizedUiPath(selectedActionGame?.primaryExecutable)===intent.primary&&
    !editDraft?.primaryDirty&&!editDraft?.launchEdits&&editorSaveFeedbackCurrent();
}
function steamCardCommitConfirmed(result,intent,updating) {
  const receipt=steamCommitReceipts.get(result);
  // Only the raw, digest-verified completion from this invocation counts.
  if(!receipt||receipt!==result.steamAddCompletion||result.readOnly===true||
     receipt.mode!=='steam-library-add-commit-all-accounts'||receipt.allSteamAccounts!==true||
     result.steamAccountWriteWarning||receipt.accountReadWarning||receipt.accountCommitWarning||
     receipt.partialSteamAccounts||receipt.displayAccountCompletionConfirmed===false||!Array.isArray(receipt.accountResults))return false;
  const accounts=new Set(), files=new Set();
  const expected = intent.primaries || new Map([[intent.key, intent.primary]]);
  let changed=false;
  for(const account of receipt.accountResults){
    const file=normalizedUiPath(account?.shortcutsVdf);
    if(account?.mode!=='steam-library-add-commit'||account.schemaVersion!==1||typeof account.accountId!=='string'||!account.accountId||
       !file||accounts.has(account.accountId)||files.has(file)||normalizedUiPath(account.dataRoot)!==intent.context.dataRoot||
       !Array.isArray(account.requestedSelections)||account.requestedSelections.length!==expected.size||!Array.isArray(account.items))return false;
    const requested = new Set(account.requestedSelections.map(normalizedUiPath));
    if (requested.size !== expected.size || [...requested].some(key => !expected.has(key))) return false;
    accounts.add(account.accountId);files.add(file);
    const seen = new Set();
    let accountChanged = false;
    for(const item of account.items){
      const key = normalizedUiPath(item?.gameDirectory);
      if (!expected.has(key)) continue;
      if (seen.has(key) || item.selectedForAdd !== true || normalizedUiPath(item.primaryExecutable) !== expected.get(key) || item.launchError) return false;
      seen.add(key);
      if (item.status === 'added-to-steam' || (updating && item.status === 'already-in-steam' && item.launchUpdated === true)) accountChanged = true;
      else if (item.status !== 'already-in-steam' || item.launchUpdated === true) return false;
    }
    if (seen.size !== expected.size) return false;
    if (accountChanged && account.committed === true && account.shortcutsVdfModified === true) changed = true;
    else if (accountChanged || account.committed !== false || account.reason !== 'nothing-ready-to-add' || account.shortcutsVdfModified === true) return false;
  }
  return changed;
}
async function joinEditedGameToSteam(withFeedback=false) {
  const game=selectedActionGame,draft=editDraft;
  if(!game||game.mediaOnly||isNativeSteamGame(game)||!game.primaryExecutable||!keyFor(game))return false;
  const key=keyFor(game),dataRoot=normalizedUiPath(snapshot.dataRoot);
  if(editDraft?.game===game&&typeof editDraft.mediaDataRoot==='string'&&editDraft.mediaDataRoot!==dataRoot){showSteamAddNotice('游戏库目录已变化，请重新打开这张卡片后再加入 Steam。',true);return false;}
  const status=editorSteamPlanStatus(game);
  if(steamShortcutStatusConflicted(status)){showSteamAddNotice('Steam 卡片冲突，本次未写入 Steam。',true,dataRoot);return false;}
  const previousTask=steamCommitTasks.get(key);if(['queued','running'].includes(previousTask?.phase)){if(previousTask.dataRoot!==undefined&&previousTask.dataRoot!==dataRoot)showSteamAddNotice('同一路径的 Steam 加入任务仍在处理，请完成后再加入。',true);return false;}
  if(editDraft?.game===game&&(editDraft.primaryDirty||editDraft.launchEdits)){showSteamAddNotice('请先保存真实主程序和启动配置，再写入 Steam。',true,dataRoot);return false;}
  const target=selectedTargetArguments([key]);
  if(canUpdateEditSteamLaunch(game,status))target.updateVbsLaunch=true;
  let intent;
  if(withFeedback===true&&dataRoot&&editorSaveFeedbackCurrent()){
    const pending={sequence:++librarySteamCardCommitSequence,context:captureSteamActionContext(),
      epoch:editPresentationEpoch,draft,key,primary:normalizedUiPath(game.primaryExecutable)};
    if(libraryInteractionMessage('librarySteamCardCommitFeedback',{sequence:pending.sequence,committed:false}))
      librarySteamCardCommitFeedback=intent=pending;
  }
  const task={phase:'queued',label:'排队加入 Steam',dataRoot,awaitingReceipt:true};
  steamCommitTasks.set(key,task);refreshCardOperationState();
  try{
    // The native FIFO performs admission again at execution time. A running
    // Steam instance is reported in the shared notice dialog; never silently closed.
    const next=await invoke('commit',target);
    const matches=typeof next?.dataRoot!=='string'||normalizedUiPath(next.dataRoot)===dataRoot;
    if(intent&&librarySteamCardCommitFeedback===intent&&steamCommitTasks.get(key)===task&&matches&&
       steamCardCommitInputCurrent(intent)&&steamCardCommitConfirmed(next,intent,target.updateVbsLaunch===true)){
      librarySteamCardCommitFeedback=null;
      libraryInteractionMessage('librarySteamCardCommitFeedback',{sequence:intent.sequence,committed:true});
    }
    const {outcomes,accountStates}=presentSteamAdd(matches?next:null,target.selectedGameDirectories,dataRoot,gameDisplayName(game),task);
    if(dataRoot===normalizedUiPath(snapshot.dataRoot)&&matches){
      snapshot=next;
      if(target.updateVbsLaunch&&editDraft===draft&&draft?.game===game&&!draft.launchEdits&&
         editorLaunchConfiguration(game).mode==='direct'&&['updated','current'].includes(outcomes.get(key))&&
         !accountStates.get(key)?.includes('existing'))editLaunchFeedback();
      // Rebase pending playback before any deferred library paint.
      syncOpenEditorMedia();
      renderCardOperationLibrary('steam-commit-card-presentation');
    }
    return true;
  }catch(error){task.phase='failed';task.label='加入失败';task.error=error?.message||String(error);showSteamAddNotice(task.error,true,dataRoot);return false;}
  finally{
    if(intent&&librarySteamCardCommitFeedback===intent)librarySteamCardCommitFeedback=null;
    delete task.awaitingReceipt;refreshCardOperationState();
  }
}
$('#edit-add-to-steam').addEventListener('click',event=>joinEditedGameToSteam(workspaceTouchFeedback(event,event.currentTarget)));
function retireSteamRuntimeFeedback() {
  if(librarySteamCardCommitFeedback?.statusCurrent)librarySteamCardCommitFeedback=null;
}
function finishSteamRuntimeFeedback(intent) {
  if(librarySteamCardCommitFeedback!==intent)return;
  librarySteamCardCommitFeedback=null;
  if(intent.statusCurrent())libraryInteractionMessage('librarySteamCardCommitFeedback',{sequence:intent.sequence,committed:true});
}
async function activateSteamRuntimeState(button, withFeedback=false) {
  if(!libraryRenderAllowed() || !workspaceInputTarget(button) || activeWorkspaceModal() ||
     workspaceDropdownCurrent(openWorkspaceDropdownState))return;
  const running=steamRuntimeState.running, client=running===true?captureSteamClient(steamRuntimeState):null;
  if(running===true && !client || running===false && steamRuntimeRequest || running===null)return;
  let intent=null;
  if(withFeedback && libraryInteractionFeedbackAvailable){
    // Share the bounded Steam operation ticket; graceful shutdown can outlast a short UI save.
    const context=captureSteamActionContext(), page=librarySidebarState()?.page;
    const pending={sequence:++librarySteamCardCommitSequence,statusCurrent:()=>
      steamActionContextCurrent(context) && libraryRenderAllowed() && isVisuallyPresent(button) &&
      librarySidebarState()?.page===page && !workspaceDropdownCurrent(openWorkspaceDropdownState) &&
      (running ? pending.busyOwner && busyOwner===pending.busyOwner && activeWorkspaceModal()===busy : !activeWorkspaceModal())};
    if(libraryInteractionMessage('librarySteamCardCommitFeedback',{sequence:pending.sequence,committed:false}))
      librarySteamCardCommitFeedback=intent=pending;
  }
  try {
    if(running)await closeSteamOnly(client,intent);
    else {
      const result=await refreshSteamRuntimeState(true);
      if(intent && typeof result?.steamRunning==='boolean' && typeof result.steamPath==='string' &&
         result.requiresClose===result.steamRunning && result.restartBigPicture===false)finishSteamRuntimeFeedback(intent);
    }
  } finally {
    if(intent && librarySteamCardCommitFeedback===intent)librarySteamCardCommitFeedback=null;
  }
}
$('#steam-runtime-state')?.addEventListener('click',event=>activateSteamRuntimeState(event.currentTarget,workspaceTouchFeedback(event,event.currentTarget)));
$('#steam-commit-close').addEventListener('click', closeSteamCommit); $('#steam-commit-cancel').addEventListener('click', closeSteamCommit);
$('#steam-commit-confirm').addEventListener('click', event => confirmBatchSteamCommit(workspaceTouchFeedback(event, event.currentTarget)));
async function confirmBatchSteamCommit(withFeedback = false) {
  const modal = $('#steam-commit-modal');
  if (!libraryRenderAllowed() || activeWorkspaceModal() !== modal || !workspaceInputTarget($('#steam-commit-confirm'))) return;
  const request = pendingSteamCommitArguments;
  closeSteamCommit();
  if (!request?.target.selectedGameDirectories.length) return;
  const { target, context, primaries, current, samePage } = request;
  const submit = request.submit ?? bindWorkspaceActionInvoke();
  if (!current()) return showSteamAddNotice('游戏库或页面已变化，请重新选择要加入的游戏。', true);
  let intent;
  if (withFeedback && context.dataRoot) {
    const pending = { sequence: ++librarySteamCardCommitSequence, context, primaries,
      batchCurrent: () => libraryRenderAllowed() && samePage() && !workspaceDropdownCurrent(openWorkspaceDropdownState) &&
        (pending.busyOwner ? busyOwner === pending.busyOwner && activeWorkspaceModal() === busy :
          steamCommitConfirmationPreflight === context && !activeWorkspaceModal()) };
    if (libraryInteractionMessage('librarySteamCardCommitFeedback', { sequence: pending.sequence, committed: false }))
      librarySteamCardCommitFeedback = intent = pending;
  }
  try {
    let preflight;
    steamCommitConfirmationPreflight=context;
    try { preflight=await submit('steamCommitPreflight'); }
    finally { if(steamCommitConfirmationPreflight===context)steamCommitConfirmationPreflight=null; }
    if (!current() || !libraryRenderAllowed() || activeWorkspaceModal() || workspaceDropdownCurrent(openWorkspaceDropdownState)) return;
    applySteamRuntimeState(preflight);
    if (preflight?.steamRunning === true) {
      const steamClient = captureSteamClient(preflight);
      if (!steamClient) throw new Error('无法确认 Steam 实例身份，未请求关闭或写入，请重新检测。');
      const accepted = await askConfirm('Steam 正在运行',
        'Steam 在确认期间重新启动了，当前不能导入。确认后只关闭 Steam，关闭完成后请再次点击加入按钮。',
        '关闭 Steam', { current: () => current() && steamClientCurrent(steamClient) });
      if (!accepted || !current()) return;
      await closeSteamOnly(steamClient, undefined, submit);
    } else if (preflight?.steamRunning === false) await runBusy('commit', '正在事务写入 Steam',
      '逐账户备份、暂存、写入并重新解析 shortcuts.vdf。', target, '', undefined, undefined, intent, submit);
    else throw new Error('无法确认 Steam 是否已关闭，未写入，请重新检测。');
  } catch (error) { if (steamActionContextCurrent(context)) showSteamAddNotice(error?.message || String(error), true, context.dataRoot); }
  finally {
    if (intent && librarySteamCardCommitFeedback === intent) librarySteamCardCommitFeedback = null;
    presentQueuedConfirmations();
  }
}
function closeSteamDelete() {
  $('#steam-delete-modal').classList.add('hidden');
  pendingSteamDeleteArguments = null;
  const trigger = $('#delete-button');
  if (!trigger.disabled && isVisuallyPresent(trigger)) focusWorkspaceElement(trigger);
  queueMicrotask(presentQueuedConfirmations);
}
let batchSteamRemovalRequest=null;
function requestSteamDelete() {
  if (steamActionContextCurrent(batchSteamRemovalRequest)||!libraryRenderAllowed()||!busy.classList.contains('hidden')||steamDecisionVisible()||steamActionContextCurrent(steamCommitConfirmationPreflight)||!$('#steam-add-notice-modal').classList.contains('hidden')) return;
  // Confirm exactly the displayed selection. Background library refreshes
  // may change the visible/default selection while this dialog is open.
  const confirmed=selectedConfirmedBatchSteamCards();
  const target = selectedTargetArguments([...confirmed.keys()]);
  target.expectedDeletePrimaries = [...confirmed].map(([gameDirectory, identity]) => ({gameDirectory, primaryExecutable:JSON.parse(identity)[0]}));
  const count = target.selectedGameDirectories.length;
  if (!count) return showNotice('当前页面没有已选中的 Steam 快捷方式。', true, libraryNotice);
  pendingSteamDeleteArguments = { target, confirmed, dataRoot: normalizedUiPath(snapshot.dataRoot) };
  $('#delete-summary').textContent = libraryText('将从全部 Steam 大屏用户中删除 '+count+' 个明确匹配的快捷方式。');
  $('#steam-delete-modal').classList.remove('hidden');
  focusModalItem($('#steam-delete-modal'));
}
$('#delete-button').addEventListener('click', requestSteamDelete);
$('#steam-delete-close').addEventListener('click', closeSteamDelete);
$('#steam-delete-cancel').addEventListener('click', closeSteamDelete);
async function confirmBatchSteamRemoval(withFeedback=false) {
  const submit = bindWorkspaceActionInvoke();
  if(activeWorkspaceModal()!==$('#steam-delete-modal')||!workspaceInputTarget($('#steam-delete-confirm')))return;
  const request = pendingSteamDeleteArguments;
  closeSteamDelete();
  if (!request?.target.selectedGameDirectories.length) return;
  if (request.dataRoot !== normalizedUiPath(snapshot.dataRoot)) return showNotice('游戏库目录已变化，请重新选择要删除的 Steam 快捷方式。', true, libraryNotice);
  if(!batchSteamCardsCurrent(request.confirmed))
    return showNotice('Steam 卡片或确认状态已变化，未删除。请刷新后重新选择。',true,libraryNotice);
  const context=captureSteamActionContext();
  const owned=()=>batchSteamRemovalRequest===context&&steamActionContextCurrent(context);
  const cardsCurrent=()=>owned()&&activeTab==='in-steam'&&batchSteamCardsCurrent(request.confirmed);
  const steamRemovalFeedback=createLibraryGameRemovalFeedback(context,()=>owned()&&activeTab==='in-steam');
  batchSteamRemovalRequest=context;
  try {
    if(withFeedback)steamRemovalFeedback.accept();
    steamCommitConfirmationPreflight=context;
    let preflight;
    try { preflight=await submit('steamCommitPreflight'); }
    finally { if(steamCommitConfirmationPreflight===context)steamCommitConfirmationPreflight=null; }
    if(!cardsCurrent()||!libraryRenderAllowed())return;
    const running=preflight?.steamRunning,client=captureSteamClient(preflight);
    applySteamRuntimeState(preflight);
    if((running!==true&&running!==false)||(running&&!client))throw new Error('无法确认 Steam 运行状态或当前实例，本次未移出。');
    const ready=()=>cardsCurrent()&&libraryRenderAllowed()&&busy.classList.contains('hidden')&&(!running||steamClientCurrent(client));
    if(running){
      steamRemovalFeedback.retire();
      const accepted=await askConfirm('移出 Steam',`将先正常退出 Steam，再移出已确认的 ${request.target.selectedGameDirectories.length} 张快捷方式。本地记录保留，完成后请手动打开 Steam。`,
        '关闭 Steam 并移出',{current:()=>cardsCurrent()&&steamClientCurrent(client),onUserAccept:steamRemovalFeedback.accept});
      if(!accepted)return;
    }
    if(!ready())return;
    const target=running?{...request.target,forceCloseSteam:true,steamClient:client}:request.target;
    await runBusy('deleteFromSteam', '正在事务删除 Steam 快捷方式',running?'正在退出 Steam，再逐账户备份、删除并校验。':'逐账户备份、暂存、删除并校验 shortcuts.vdf。',
      target,'Steam 快捷方式删除已处理，本地游戏库记录已保留。',undefined,steamRemovalFeedback,undefined,submit);
  } catch(error) { if(owned())showSteamRemovalNotice(error?.message||String(error),true,context.dataRoot); }
  finally { steamRemovalFeedback.retire();if(batchSteamRemovalRequest===context)batchSteamRemovalRequest=null;presentQueuedConfirmations(); }
}
$('#steam-delete-confirm').addEventListener('click', event => confirmBatchSteamRemoval(workspaceTouchFeedback(event,event.currentTarget)));
document.querySelectorAll('.page-tab').forEach(tab => tab.addEventListener('click', () => { closeLibraryMenuPanels(); activeTab = tab.dataset.tab; renderLibrary(); }));
$('#edit-back-button').addEventListener('click', closeEdit); $('#edit-folder').addEventListener('click', () => selectedActionGame && invoke('openFolder', { path: selectedActionGame.gameDirectory }).catch(error => showError(error, libraryNotice))); $('#artwork-cancel')?.addEventListener('click', cancelArtworkEditor); $('#artwork-save')?.addEventListener('click', confirmArtworkDraft); document.querySelectorAll('.artwork-pane[data-artwork-editable="true"]').forEach(pane => { const type = pane.dataset.artworkType; const preview = pane.querySelector('.artwork-dropzone'); preview?.addEventListener('click', () => openArtworkActionMenu(type)); preview?.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); openArtworkActionMenu(type); } }); });
$('#artwork-action-close').addEventListener('click', () => closeArtworkActionMenu(true)); $('#artwork-action-search').addEventListener('click', () => artworkActionForCurrentType('search')); $('#artwork-action-replace').addEventListener('click', () => artworkActionForCurrentType('replace')); $('#artwork-action-delete').addEventListener('click', () => artworkActionForCurrentType('delete'));
$('#artwork-search-close').addEventListener('click', cancelArtworkTask); $('#artwork-search-cancel').addEventListener('click', cancelArtworkTask); $('#identity-search-cancel').addEventListener('click', cancelIdentitySearch);
function applyEditorPrimaryBucketDraft(draft){
  if(!draft.bucketEdits)draft.bucket=editorBucketForRows(draft.bucketRows,keyFor(draft.game),normalizedUiPath(draft.game.primaryExecutable));
}
function applyEditorPrimaryLaunchDraft(draft){
  const {game,original,primaryBaselines,launchPatch}=draft;
  const changed=normalizedUiPath(game.primaryExecutable)!==normalizedUiPath(original.primaryExecutable);
  const saved=changed?primaryBaselines[normalizedUiPath(game.primaryExecutable)]?.launch:original.override?.launchConfiguration;
  if(changed||draft.launchEdits){
    game.override.launchConfiguration={...editorLaunchConfiguration({override:{launchConfiguration:saved},steam:changed?null:original.steam}),...launchPatch};
  }else if(saved)game.override.launchConfiguration=structuredClone(saved);
  else delete game.override.launchConfiguration;
}
$('#edit-primary-select').addEventListener('change', event => {
  const value=event.target.value;
  if(!selectedActionGame||!editDraft||isNativeSteamGame(selectedActionGame)||!value||normalizedUiPath(selectedActionGame.primaryExecutable)===normalizedUiPath(value))return;
  selectedActionGame.primaryExecutable=value;
  ++editDraft.primaryEdits;
  editDraft.primaryDirty=normalizedUiPath(value)!==normalizedUiPath(editDraft.original.primaryExecutable);
  applyEditorPrimaryBucketDraft(editDraft);
  applyEditorPrimaryLaunchDraft(editDraft);
  event.selectionChanged=true;
  renderEditDraft(selectedActionGame);showNotice('主程序已暂存；点击“保存内容”才会写入配置。',false,libraryNotice);
  if(event.workspaceTouchSelection&&libraryRenderAllowed())libraryInteractionMessage('librarySelectionFeedback');
});
$('#edit-bucket-select').addEventListener('change', event => {
  if(!editDraft||!selectedActionGame||editDraft.bucket===event.target.value&&!event.workspaceBucketRepair)return;
  ++editDraft.bucketEdits;editDraft.bucket=event.target.value;
  event.selectionChanged=true;
  setBucketOptions(editDraft.bucket);renderEditDraft(selectedActionGame);
  showNotice('页面归类已暂存；点击“保存内容”才会写入配置。',false,libraryNotice);
  if(event.workspaceTouchSelection)libraryInteractionMessage('librarySelectionFeedback');
});
$('#identity-form').addEventListener('submit', async event => { event.preventDefault(); syncIdentityDraft(); await searchGame(); });
$('#identity-name-candidates').addEventListener('change',event=>{
  const select=event.currentTarget;
  event.selectionChanged=selectInlineIdentityName(select);
  select.value='';
  if(event.selectionChanged&&event.workspaceTouchSelection)libraryInteractionMessage('librarySelectionFeedback');
});
$('#identity-steam-id-clear').addEventListener('click',event=>{
  const button=event.currentTarget,feedback=workspaceTouchFeedback(event,button);
  if(clearIdentityDraftSteamId(button)&&feedback)libraryInteractionMessage('librarySelectionFeedback');
});
$('#identity-name').addEventListener('input', () => { syncIdentityDraft('name'); renderEditDraft(selectedActionGame); });
$('#identity-steam-id').addEventListener('input', () => { syncIdentityDraft('steamId'); renderEditDraft(selectedActionGame); });
async function saveEditorContent(withFeedback) {
  const submit = bindWorkspaceActionInvoke();
  if(!editorSaveFeedbackCurrent()||!workspaceInputTarget($('#edit-save-content')))return;
  if(!editDraft||!(selectedActionGame?.primaryExecutable||nativeEditorMissingPrimary(selectedActionGame)))return;
  const epoch=editPresentationEpoch,context=captureSteamActionContext();
  let saved;
  if(!await persistEditDraft(game=>{saved=game;},withFeedback)||!saved)return;
  const current=()=>steamActionContextCurrent(context)&&libraryRenderAllowed()&&epoch===editPresentationEpoch&&
    keyFor(selectedActionGame||{})===keyFor(saved)&&normalizedUiPath(selectedActionGame?.primaryExecutable)===normalizedUiPath(saved.primaryExecutable)&&
    canRepairEditorSteamArtwork();
  if(!current())return;
  await requestEditorSteamArtworkRepair(true,false,submit);
}
$('#edit-save-content').addEventListener('click',event=>{
  void saveEditorContent(event.isTrusted&&workspaceFeedbackTarget(event.currentTarget));
});
$('#edit-remove-game').addEventListener('click',requestEditorRecordRemoval);
let editorSteamRemovalRequest=null;
async function requestEditorSteamRemoval() {
  const submit = bindWorkspaceActionInvoke();
  const draft=editDraft,game=draft?.original,epoch=editPresentationEpoch,context=captureSteamActionContext();
  const sameEditor=()=>steamActionContextCurrent(context)&&editDraft===draft&&epoch===editPresentationEpoch&&
    !$('#edit-modal').classList.contains('hidden');
  const current=()=>sameEditor()&&editorSteamMembership()==='joined'&&!$('#edit-remove-from-steam').disabled;
  if(editorSteamRemovalRequest||!current()||!libraryRenderAllowed()||activeWorkspaceModal()!==$('#edit-modal'))return;
  const steamRemovalFeedback=createLibraryGameRemovalFeedback(context,sameEditor);
  editorSteamRemovalRequest=context;
  try {
    const preflight=await submit('steamCommitPreflight');
    if(!current())return;
    const running=preflight?.steamRunning,client=captureSteamClient(preflight);
    applySteamRuntimeState(preflight);
    if((running!==true&&running!==false)||(running&&!client))throw new Error('无法确认 Steam 运行状态或当前实例，本次未移出。');
    const canConfirm=()=>current()&&(!running||steamClientCurrent(client));
    const accepted=await askConfirm('移出 Steam',
      `将从本机 Steam 各账户删除「${gameDisplayName(game)}」唯一匹配的非 Steam 快捷方式。本地游戏、游戏库记录、素材和启动配置会保留。`+
      (running?'\n确认后会先正常退出 Steam，完成后请手动打开 Steam。':''),
      running?'关闭 Steam 并移出':'移出 Steam',{current:canConfirm,onUserAccept:steamRemovalFeedback.accept});
    if(!accepted||!canConfirm()||!libraryRenderAllowed()||!busy.classList.contains('hidden'))return;
    const target={...selectedTargetArguments([game.gameDirectory]),expectedPrimaryExecutable:game.primaryExecutable};
    if(running){target.forceCloseSteam=true;target.steamClient=client;}
    await runBusy('deleteFromSteam','正在移出 Steam',running?'正在退出 Steam，并备份、删除和校验这张快捷方式。':'正在备份、删除和校验这张快捷方式。',
      target,'已移出 Steam，本地游戏库记录已保留。',undefined,steamRemovalFeedback,undefined,submit);
  } catch(error) { if(current())showSteamRemovalNotice(error?.message||String(error),true,context.dataRoot); }
  finally { steamRemovalFeedback.retire();editorSteamRemovalRequest=null; }
}
$('#edit-remove-from-steam').addEventListener('click',requestEditorSteamRemoval);
async function requestEditorShortcutLifetime() {
  const submit = bindWorkspaceActionInvoke();
  const target = editorShortcutLifetimeTarget(), draft = editDraft, epoch = editPresentationEpoch;
  const context = captureSteamActionContext();
  const key = JSON.stringify(target);
  const sameEditor = () => steamActionContextCurrent(context) && draft === editDraft && epoch === editPresentationEpoch &&
    !$('#edit-modal').classList.contains('hidden');
  const current = () => sameEditor() && JSON.stringify(editorShortcutLifetimeTarget()) === key &&
    !['queued','running'].includes(activeCardOperation(draft?.original)?.phase);
  const canProceed = () => libraryRenderAllowed() && busy.classList.contains('hidden') && activeWorkspaceModal() === $('#edit-modal');
  if (!target || editorShortcutLifetimeRequest || !canProceed() || $('#edit-steam-shortcut-lifetime').disabled) return;
  const { restore, ...args } = target;
  const title = restore ? '还原 Steam 启动方式' : '修复 Steam 运行状态';
  const checkOffline = async () => {
    const facts = await submit('steamCommitPreflight');
    if (!current() || !canProceed()) return false;
    if (facts?.steamRunning !== false) throw new Error('请先完全退出 Steam，再重新操作。未修改卡片。');
    return true;
  };
  const receiptMatches = (receipt, committed) => receipt?.committed === committed && receipt.accountId === args.accountId &&
    String(receipt.appid) === args.appid && receipt.gameid === args.gameid &&
    normalizedUiPath(receipt.shortcutsVdf) === normalizedUiPath(args.shortcutsVdf);
  const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const validTransaction = value => typeof value === 'string' && /^[0-9-]{1,64}$/.test(value);
  let submitted = false;
  editorShortcutLifetimeRequest = context;
  renderEditorShortcutLifetime();
  try {
    if (!await checkOffline() || !current()) return;
    const preview = await submit(restore ? 'planRestoreSteamShortcutLifetime' : 'planSteamShortcutLifetime', args);
    if (!current() || !canProceed()) return;
    const currentSha256 = restore ? preview?.currentSha256 : preview?.beforeSha256;
    if (!receiptMatches(preview, false) || !validHash(currentSha256) || (restore && !validTransaction(preview.transactionId)))
      throw new Error('未能核对预览。本次未修改卡片。');
    const detail = restore ? '恢复原来的启动目标与参数。' : '让原卡在游戏接棒后继续保持运行状态，保留原卡、素材、工作目录和启动参数。';
    const name = editorSteamPlanRow(draft.original)?.steamShortcutName || gameDisplayName(draft.original);
    if (!await askConfirm(title, `Steam 账户 ${args.accountId}：「${name}」\n\n${detail}`, restore ? '还原' : '启用修复', {current}) ||
        !current() || !canProceed() || !await checkOffline() || !current() || !canProceed()) return;
    const transaction = restore ? { transactionId: preview.transactionId } : {};
    submitted = true;
    const result = await submit(restore ? 'restoreSteamShortcutLifetime' : 'applySteamShortcutLifetime',
      { ...args, ...transaction, currentSha256, steamClosedConfirmed: true });
    if (!receiptMatches(result, true) || result.beforeSha256 !== currentSha256 || !validHash(result.afterSha256) ||
        !validTransaction(result.transactionId)) throw new Error('写入回执无法核对。');
    if (sameEditor()) showSteamAddNotice('原卡启动设置已更新。请手动重开 Steam。', false, context.dataRoot, title);
  } catch (error) {
    if (sameEditor()) showSteamAddNotice(submitted ? '写入结果未能确认，正在重新读取 Steam 卡片；不会自动重试。' :
      (error?.message || String(error)), true, context.dataRoot, title);
  } finally {
    editorShortcutLifetimeRequest = null;
    if (steamActionContextCurrent(context)) {
      if (submitted) {
        ++silentSteamReconcileRevision;
        snapshot = { ...snapshot, shortcutLifetimePlanFresh: false };
        scheduleSilentRefresh({ advisory: true, steamPlan: true });
      }
      if (libraryRenderAllowed() && !$('#edit-modal').classList.contains('hidden')) renderEditorShortcutLifetime();
    }
  }
}
$('#edit-steam-shortcut-lifetime').addEventListener('click',requestEditorShortcutLifetime);
$('#confirm-cancel').addEventListener('click', () => closeConfirm(false)); $('#confirm-confirm').addEventListener('click', event => closeConfirm(true,Boolean(confirmReturnFocus?.onUserAccept)&&workspaceTouchFeedback(event,event.currentTarget))); $('#confirm-close').addEventListener('click', () => closeConfirm(false));
$('#confirm-alternative').addEventListener('click', event => { if (confirmReturnFocus?.alternativeLabel) closeConfirm('alternative',Boolean(confirmReturnFocus.onUserAccept)&&workspaceTouchFeedback(event,event.currentTarget)); });
function routeWorkspaceKey(event) {
  // Native form controls must keep Enter/Space/arrows for text entry,
  const isBack = event.key === 'Escape' || event.key === 'Esc' || event.code === 'Escape';
  // selection and browser control behavior. Escape/B remains a deliberate
  // workspace back/cancel action even while an input has focus. Also stop any
  // event already consumed by a card or modal control from reaching the global
  // router.
  const semanticWorkspaceAction = event.workspaceAction === true;
  const activeInput = event.target || document.activeElement;
  const lockedControllerInput = activeInput?.matches?.('[data-controller-input]') && activeInput.readOnly;
  if (event.defaultPrevented || (!isBack && !semanticWorkspaceAction && isFormInputTarget(activeInput) && !lockedControllerInput)) return;
  if (lockedControllerInput && !semanticWorkspaceAction && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    beginControllerTextInput(activeInput);
    return;
  }
  if (isBack && document.activeElement?.dataset?.controllerEditing === 'true') {
    event.preventDefault();
    controllerBackLastAt = 0;
    if (controllerBackResetTimer) window.clearTimeout(controllerBackResetTimer);
    controllerBackResetTimer = 0;
    const input = document.activeElement;
    finishControllerTextInput(input);
    // Remove the editable DOM focus before selecting the locked field again.
    // This ends text entry without closing the editor or arming double-B exit.
    input.blur();
    focusWorkspaceElement(input, false);
    return;
  }
  if (semanticWorkspaceAction && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    finishControllerTextInput(document.activeElement);
  }
  if (workspaceDropdownKey(event)) return;
  if(isBack&&librarySidebarState()?.page!=='library'&&librarySidebarState()&&!activeWorkspaceModal()){event.preventDefault();controllerBackLastAt=0;if(controllerBackResetTimer)window.clearTimeout(controllerBackResetTimer);controllerBackResetTimer=0;librarySidebarPage();return;}
  if (isBack) {
    event.preventDefault();
    const isControllerBack = semanticWorkspaceAction;
    if (isControllerBack && !activeWorkspaceModal()) {
      const now = performance.now();
      const isDouble = controllerBackLastAt > 0 && now - controllerBackLastAt <= CONTROLLER_B_DOUBLE_MS;
      if (controllerBackResetTimer) window.clearTimeout(controllerBackResetTimer);
      if (isDouble) {
        controllerBackLastAt = 0;
        controllerBackResetTimer = 0;
        // closeWorkspace is the same native close path used by the header.
        // WM_CLOSE restores and focuses YeManCC in parent mode.
        retireSteamRuntimeFeedback();
        invoke('closeWorkspace').catch(() => {});
        return;
      }
      controllerBackLastAt = now;
      const token = now;
      controllerBackResetTimer = window.setTimeout(() => {
        if (controllerBackLastAt === token) controllerBackLastAt = 0;
        controllerBackResetTimer = 0;
      }, CONTROLLER_B_DOUBLE_MS + 40);
    }
    const steamNotice = $('#steam-add-notice-modal');
    if (!steamNotice.classList.contains('hidden') &&
        (!steamAddNoticeArtworkReturn || activeWorkspaceModal() === steamNotice)) return closeSteamAddNotice();
    if (closeArtworkActionMenu(true)) return;
    if (!busy.classList.contains('hidden')) return cancelActiveTask();
    if (!$('#identity-search-modal').classList.contains('hidden')) return cancelIdentitySearch();
    if (!$('#artwork-search-modal').classList.contains('hidden')) return cancelArtworkTask();
    if (!$('#confirm-modal').classList.contains('hidden')) return closeConfirm(false);
    if (!$('#steam-commit-modal').classList.contains('hidden')) return closeSteamCommit();
    if (closeSharedWallpaperPlayback()) return;
    if (closeEditLaunchMenu()) return;
    if (!$('#edit-modal').classList.contains('hidden')) return closeEdit();
    if (!$('#steam-delete-modal').classList.contains('hidden')) return closeSteamDelete();
    const hadLibraryPanel = !$('#directory-settings-panel')?.classList.contains('hidden') || !$('#manual-game-panel')?.classList.contains('hidden');
    if (hadLibraryPanel) { closeLibraryMenuPanels(); return; }
    // At the library root a single controller B is deliberately a no-op.
    // The second B inside the same window is handled above as the explicit
    // close gesture; keyboard Escape keeps its existing direct-close behavior.
    if (!$('#library-view').classList.contains('hidden')) {
      closeEdit();
      if (!isControllerBack) { retireSteamRuntimeFeedback(); invoke('closeWorkspace').catch(() => {}); }
      return;
    }
  }
  if (handleModalGamepadKey(event)) return;
  if (handleLibraryGamepadKey(event)) return;
  handleEntryGamepadKey(event);
}
// These outcomes mirror library_key_feedback.h. A consumed key or a click
// alone is not proof of movement or a successful configuration operation.
const workspaceFeedback = Object.freeze({ silent: 0, move: 1, section: 2, open: 3, close: 4, confirm: 5 });
const workspaceDismissControls = new Set([
  'confirm-cancel', 'confirm-close', 'steam-add-notice-close', 'steam-add-notice-confirm',
  'edit-back-button', 'edit-launch-close', 'edit-launch-cancel', 'artwork-action-close',
  'artwork-search-close', 'artwork-search-cancel', 'shared-wallpaper-playback-close', 'shared-wallpaper-playback-back',
  'identity-search-cancel', 'steam-commit-close', 'steam-commit-cancel', 'steam-delete-close', 'steam-delete-cancel'
]);
function workspaceFeedbackTarget(target) {
  return workspaceInputTarget(target) && !target.closest('[data-key-feedback-silent]');
}
function workspaceTouchFeedback(event,target) {
  return event.isTrusted&&event.pointerType==='touch'&&workspaceFeedbackTarget(target);
}
function workspaceDraftDropdownValue(select) {
  if (!editDraft || !selectedActionGame) return undefined;
  if (select?.id === 'edit-primary-select') return selectedActionGame.primaryExecutable;
  if (select?.id === 'edit-bucket-select') return editDraft.bucket;
  if (select?.id === 'edit-launch-mode') return editorLaunchConfiguration(editDraft.game).mode;
  return undefined;
}
function workspaceActionSnapshot(directional) {
  const focus = document.activeElement;
  const dropdown = workspaceDropdownCurrent(openWorkspaceDropdownState) ? openWorkspaceDropdownState : null;
  if (directional) return { focus, dropdown, highlight: dropdown?.highlight };
  return { focus, dropdown, modal: activeWorkspaceModal(), tab: activeTab, page: librarySidebarState()?.page,
    draft: dropdown && workspaceDraftDropdownValue(dropdown.select), editor: editDraft,
    bucketEdits: dropdown?.select.id==='edit-bucket-select' ? editDraft?.bucketEdits : undefined,
    actionable: workspaceFeedbackTarget(focus),
    editing: focus?.dataset.controllerEditing === 'true', details: focus?.matches('summary') ? focus.parentElement : null,
    expanded: focus?.matches('summary') && focus.parentElement?.open };
}
function workspaceActionResult(action, before, directional) {
  const focus = document.activeElement;
  const moved = focus !== before.focus && workspaceFeedbackTarget(focus);
  if (before.dropdown && !workspaceFeedbackTarget(before.dropdown.trigger)) return workspaceFeedback.silent;
  if (directional) {
    const movedOption = workspaceDropdownCurrent(before.dropdown) && before.highlight !== before.dropdown.highlight;
    return (before.dropdown ? movedOption : moved) ? workspaceFeedback.move : workspaceFeedback.silent;
  }
  if (action === 'accept' && before.focus !== document.body && !before.actionable) return workspaceFeedback.silent;
  if (activeTab !== before.tab || librarySidebarState()?.page !== before.page) return workspaceFeedback.section;
  const modal = activeWorkspaceModal();
  if (before.modal !== modal) {
    if (before.modal && !isVisuallyPresent(before.modal)) {
      // An accepted dialog can close before its save/launch has even started.
      return action === 'back' || (action === 'accept' && before.modal.contains(before.focus) && workspaceDismissControls.has(before.focus.id))
        ? workspaceFeedback.close : workspaceFeedback.silent;
    }
    if (modal) return workspaceFeedback.open;
  }
  if (action === 'accept' && !before.dropdown && workspaceFeedbackTarget(openWorkspaceDropdownState?.trigger)) return workspaceFeedback.confirm;
  if (action === 'accept' && before.dropdown && !openWorkspaceDropdownState && before.draft !== undefined && before.editor === editDraft) {
    const select = before.dropdown.select;
    const value = workspaceDraftDropdownValue(select);
    if (value === select.value && (value !== before.draft ||
        before.bucketEdits !== undefined && before.bucketEdits !== editDraft.bucketEdits)) return workspaceFeedback.confirm;
  }
  if (action === 'back' && before.dropdown && !openWorkspaceDropdownState) return workspaceFeedback.confirm;
  if (action === 'accept' && (!before.editing && focus === before.focus && focus?.dataset.controllerEditing === 'true' ||
      before.details?.isConnected && before.details.open !== before.expanded)) return workspaceFeedback.confirm;
  if (action === 'back' && before.editing && before.focus?.dataset.controllerEditing !== 'true') return workspaceFeedback.confirm;
  if (moved && (action === 'back' || (action === 'edit' && !before.modal))) return workspaceFeedback.move;
  return workspaceFeedback.silent;
}
function routeWorkspaceAction(action, feedback = false) {
  const actionName = String(action || '');
  const directional = ['navigate-left', 'navigate-right', 'navigate-up', 'navigate-down'].includes(actionName);
  if (directional) {
    const now = performance.now();
    if (actionName === lastDirectionalAction && now - lastDirectionalActionAt < DIRECTIONAL_ACTION_DEDUPE_MS) return feedback ? workspaceFeedback.silent : true;
    lastDirectionalAction = actionName;
    lastDirectionalActionAt = now;
  }
  const key = {
    'navigate-left': 'ArrowLeft',
    'navigate-right': 'ArrowRight',
    'navigate-up': 'ArrowUp',
    'navigate-down': 'ArrowDown',
    'accept': 'Enter',
    'back': 'Escape',
    'edit': 'x'
  }[actionName];
  if (!key) {
    if (action === 'tab-previous' || action === 'tab-next') {
      const before = activeTab;
      if (!$('#library-view').classList.contains('hidden') && !libraryModalOpen()) cycleLibraryTab(action === 'tab-next' ? 1 : -1);
      return feedback ? activeTab === before ? workspaceFeedback.silent : workspaceFeedback.section : true;
    }
    return feedback ? workspaceFeedback.silent : false;
  }
  const before = feedback ? workspaceActionSnapshot(directional) : null;
  const event = {
    key,
    code: key === 'Escape' ? 'Escape' : key,
    workspaceAction: true,
    acceptFeedback: feedback && actionName === 'accept',
    preventDefault() {},
    stopPropagation() {}
  };
  routeWorkspaceKey(event);
  if (event.workspaceDeferredFeedback) return feedback ? workspaceFeedback.silent : true;
  if (event.selectionChanged) return workspaceFeedback.confirm;
  return before ? workspaceActionResult(actionName, before, directional) : true;
}
window.addEventListener('workspace-action', event => {
  const previous = workspaceActionPower;
  workspaceActionPower = event.ymccPower ?? previous;
  try {
    if (event.ymccFeedback === 0) event.ymccFeedback = routeWorkspaceAction(event.detail, true);
    else routeWorkspaceAction(event.detail);
  } finally {
    workspaceActionPower = previous;
  }
});
window.addEventListener('keydown', routeWorkspaceKey);
let refreshAfterScrapeTimer = 0;
let silentRefreshPending = false;
let silentRefreshAdvisory = false, silentRefreshPreserveWaiting = false;
let silentRefreshSteamPlan = false;
let silentRefreshInFlight = null;
let silentRefreshRetryAt = 0;
let silentRefreshClosed = false;
let silentRefreshEpoch = 0;
let silentSteamReconcileRevision = 0;
let silentRenderPending = false;
let silentRefreshDeferredRender = false;
function libraryRenderAllowed(){return !silentRefreshClosed&&!document.hidden&&document.hasFocus();}
function syncLibraryAnimationActivity(){
  const paused=!libraryRenderAllowed(),root=document.documentElement;
  if(root.classList.contains('workspace-background')!==paused)root.classList.toggle('workspace-background',paused);
}
syncLibraryAnimationActivity();
function renderSilentSnapshot(){
  if(!libraryRenderAllowed()){silentRenderPending=true;return;}
  silentRenderPending=false;
  renderEntry();
  if(!$('#library-view').classList.contains('hidden'))renderLibrary();
}
function scheduleSilentRefresh(options = {}) {
  if(silentRefreshClosed)return;
  if(options.advisory===true)silentRefreshAdvisory=true;
  if(options.preserveWaiting===true)silentRefreshPreserveWaiting=true;
  if(options.steamPlan===true)silentRefreshSteamPlan=true;
  silentRefreshPending=true;
  if(!libraryRenderAllowed()||refreshAfterScrapeTimer||silentRefreshInFlight)return;
  refreshAfterScrapeTimer=window.setTimeout(()=>{
    refreshAfterScrapeTimer=0;
    if(!libraryRenderAllowed())return;
    silentRefreshPending=false;
    const epoch=silentRefreshEpoch,dataRoot=normalizedUiPath(snapshot.dataRoot),revision=silentSteamReconcileRevision;
    const current=()=>!silentRefreshClosed&&epoch===silentRefreshEpoch&&dataRoot===normalizedUiPath(snapshot.dataRoot)&&revision===silentSteamReconcileRevision;
    const refreshSteamPlan=silentRefreshSteamPlan;silentRefreshSteamPlan=false;
    const retry=()=>{
      silentRefreshPending=true;
      if(refreshSteamPlan)silentRefreshSteamPlan=true;
      silentRefreshRetryAt=performance.now()+20000;
    };
    const request=invoke(refreshSteamPlan?'plan':'state',{},refreshSteamPlan?0:5000).then(next=>{
      if(!current())return;
      const unconfirmed=refreshSteamPlan&&(next.readOnly===true||next.steamPlanReadPending===true||next.steamPlanError!=null);
      if(unconfirmed)retry();else silentRefreshRetryAt=0;
      if(silentRefreshAdvisory){
        applyLibrarySnapshot(next,{normalized:true,deferRender:true,preserveWaiting:silentRefreshPreserveWaiting});
        if(!silentRefreshPending){silentRefreshAdvisory=false;silentRefreshPreserveWaiting=false;}
      }else snapshot=preserveNewerEditorMedia(next);
      syncOpenEditorMedia();
      silentRenderPending=true;
      // A change during the read needs one follow-up. Do not render an
      // intermediate tree that would be rebuilt again a moment later.
      if(unconfirmed||!silentRefreshPending||silentRefreshDeferredRender){silentRefreshDeferredRender=false;renderSilentSnapshot();}
      else silentRefreshDeferredRender=true;
    }).catch(error=>{
      if(!current())return;
      retry();
      if(refreshSteamPlan){
        // A rejected bridge reply has no snapshot to revoke the cached action.
        applyLibrarySnapshot({...snapshot,steamPlanReadPending:true},{normalized:true,deferRender:true,preserveWaiting:true});
        renderSilentSnapshot();
      }
      if(libraryRenderAllowed())showNotice(error?.message||String(error),true,libraryNotice);
    }).finally(()=>{
      // A previous page lifecycle cannot clear a newer page's request owner.
      if(silentRefreshInFlight!==request)return;
      silentRefreshInFlight=null;
      if(silentRefreshPending)scheduleSilentRefresh();
    });
    silentRefreshInFlight=request;
  },Math.max(250,silentRefreshRetryAt-performance.now()));
}
function resumeSilentRefresh(){
  syncLibraryAnimationActivity();
  syncEditorSearchActivity();
  if(!libraryRenderAllowed())return;
  presentSteamAddNotice();
  presentQueuedConfirmations();
  if(cardOperationPending)scheduleCardOperationState();
  if(silentRefreshPending)scheduleSilentRefresh();
  else if(silentRenderPending)renderSilentSnapshot();
}
window.addEventListener('focus',resumeSilentRefresh);
document.addEventListener('freeze',()=>{artworkSearchFrozen=true;++artworkSearchViewEpoch;cancelArtworkPreviewWarmups();});
document.addEventListener('resume',()=>{artworkSearchFrozen=false;syncEditorSearchActivity();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){retireLibraryPathPicker();libraryPlaybackFeedback=null;libraryEditorSaveFeedback=null;libraryScanRootRemovalFeedback=null;libraryGameRemovalFeedback=null;manualScanFeedback=null;manualRefreshFeedback=null;librarySteamCardCommitFeedback=null;if(editLaunchMenu)editLaunchMenu.feedback=null;suspendCardOperationState();cancelEditReturnFocus();}resumeSilentRefresh();});
document.addEventListener('focusin',()=>{
  if(libraryGameRemovalFeedback?.owner&&activeWorkspaceModal()!==busy)libraryGameRemovalFeedback=null;
  if(libraryEditorSaveFeedback&&!editorSaveFeedbackCurrent())libraryEditorSaveFeedback=null;
  if(librarySteamCardCommitFeedback&&!steamCardCommitInputCurrent(librarySteamCardCommitFeedback))librarySteamCardCommitFeedback=null;
  if(manualScanFeedback&&activeWorkspaceModal())manualScanFeedback=null;
  if(manualRefreshFeedback&&!manualRefreshInputCurrent(manualRefreshFeedback))manualRefreshFeedback=null;
  if(libraryPathPickerOwner&&!libraryPathPickerOwner.retired){
    const modal=activeWorkspaceModal();
    if(modal&&(libraryPathPickerOwner.picking||modal!==busy))retireLibraryPathPicker();
  }
  if(editLaunchMenu?.busy&&editLaunchMenu.feedback&&activeWorkspaceModal()!==$('#edit-launch-modal'))editLaunchMenu.feedback=null;
});
window.addEventListener('blur',()=>{
  manualRefreshFeedback=null;
  libraryGameRemovalFeedback=null;
  if(libraryPathPickerOwner&&!libraryPathPickerOwner.picking)retireLibraryPathPicker();
  manualScanFeedback=null;
  libraryPlaybackFeedback=null;
  libraryEditorSaveFeedback=null;
  libraryScanRootRemovalFeedback=null;
  librarySteamCardCommitFeedback=null;
  if(editLaunchMenu)editLaunchMenu.feedback=null;
  syncLibraryAnimationActivity();
  syncEditorSearchActivity();
  suspendCardOperationState();cancelEditReturnFocus();
  if(refreshAfterScrapeTimer)clearTimeout(refreshAfterScrapeTimer);
  refreshAfterScrapeTimer=0;
});
window.addEventListener('pagehide',()=>{
  manualRefreshFeedback=null;
  libraryGameRemovalFeedback=null;
  retireLibraryPathPicker();
  manualScanFeedback=null;
  libraryPlaybackFeedback=null;
  libraryEditorSaveFeedback=null;
  libraryScanRootRemovalFeedback=null;
  librarySteamCardCommitFeedback=null;
  if(editLaunchMenu)editLaunchMenu.feedback=null;
  suspendCardOperationState();cancelEditReturnFocus();
  silentRefreshClosed=true;++silentRefreshEpoch;silentRefreshPending=true;
  cancelPendingConfirmations();
  syncLibraryAnimationActivity();
  if(identitySearchOwner||identitySearchInFlight)retireIdentitySearch();
  cancelArtworkPreviewWarmups();
  if(artworkSearchPresentationOwner||visibleArtworkGallery)retireArtworkSearchPresentation(true);
  silentRenderPending=false;silentRefreshDeferredRender=false;silentRefreshInFlight=null;
  if(refreshAfterScrapeTimer)clearTimeout(refreshAfterScrapeTimer);
  refreshAfterScrapeTimer=0;
  syncSharedWallpaperPreviewActivity();
});
window.addEventListener('pageshow',()=>{silentRefreshClosed=false;resumeSilentRefresh();});
function workspaceRefreshRequested(message) {
  return Boolean(message.snapshot) || (message.refreshRequested === true && message.refreshProtocol === 1);
}

window.chrome.webview.addEventListener('message', event => {
  const message = isWorkspaceRecord(event.data) ? event.data : {};
  if (message.kind==='event'&&message.event==='library-playback-feedback') {
    libraryPlaybackFeedbackAvailable=true;
    return;
  }
  if (message.kind==='event'&&message.event==='library-editor-save-feedback') {
    libraryEditorSaveFeedbackAvailable=true;
    return;
  }
  if(message.kind==='event'&&message.event==='library-interaction-feedback'){
    libraryInteractionFeedbackAvailable=true;
    return;
  }
  if(message.kind==='event'&&message.event==='library-game-removal-committed'){
    finishLibraryGameRemovalFeedback(message);
    return;
  }
  if (message.kind === 'response') {
    if (message.id === 0) {
      if (message.ok && isWorkspaceRecord(message.result) && ('library' in message.result || 'steamPlan' in message.result || 'config' in message.result)) {
        applyLibrarySnapshot(message.result);
      } else if (!message.ok) showError(message.error);
      return;
    }
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if(item.timer) clearTimeout(item.timer);
    // WebView can dispatch an old response before its timer after a pause.
    if (item.preflightStartedAt != null) {
      const elapsed = Date.now() - item.preflightStartedAt;
      if (elapsed < 0 || elapsed >= item.timeoutMs) {
        item.reject(new Error('Steam 状态检测超时，请重试。'));
        return;
      }
      if (message.ok) {
        let current = false;
        try {
          const token = message.steamPreflightDelivery;
          if (typeof token === 'string' && /^[1-9][0-9]{0,19}$/.test(token)) {
            current = window.chrome.webview.hostObjects.sync.steamPreflightDelivery.consume(token) === true;
          }
        } catch (_) {}
        if (!current) {
          item.reject(new Error('电源状态已变化，请重新检测 Steam 状态。'));
          return;
        }
      }
    }
    if (!message.ok) item.reject(new Error(message.error || '操作失败'));
    else {
      try { item.resolve(workspaceBridgeResult(item.command, message.result)); }
      catch (error) { reportUiError('invalid-host-snapshot', error, { command: item.command }); item.reject(error); }
    }
    return;
  }
  if (message.scrape) {
    snapshot.scrape = message.scrape;
    // Keep every data update, but paint card statuses once per visible frame.
    // Background events retain only the latest data until focus returns.
    scheduleCardOperationState();
  }
  if(message.event==='steam-commit-progress'){
    const labels={queued:message.position>1?'排队加入 Steam（第 '+message.position+' 位）':'排队加入 Steam',running:'正在加入 Steam',completed:'处理完成',partial:'部分完成',failed:'加入失败'};
    for(const directory of Array.isArray(message.directories)?message.directories:[]){
      if(typeof directory!=='string')continue;
      const key=normalizedUiPath(directory);if(!key)continue;
      const task=steamCommitTasks.get(key)||{dataRoot:normalizedUiPath(snapshot.dataRoot)};
      // Terminal progress is sent before the request's authoritative reply.
      if(task.awaitingReceipt&&['completed','partial','failed'].includes(message.phase))continue;
      task.phase=message.phase==='partial'?'completed':message.phase;task.partialAccounts=message.phase==='partial';
      task.label=labels[message.phase]||'正在处理';task.error=message.phase==='failed'?(message.error||'请重试'):'';steamCommitTasks.set(key,task);
    }
    scheduleCardOperationState(true);return;
  }
  if(message.event==='media-download-progress'){
    if(message.refreshRequested===true&&message.mediaProgressProtocol===1) scheduleSilentRefresh({advisory:true});
    else if(isWorkspaceRecord(message.mediaDownloads)) renderMediaDownloads(message.mediaDownloads,{defer:true});
    return;
  }
  if(message.event==='game-media-changed'){scheduleSilentRefresh();}else if(message.event==='game-media-sync-error'){showNotice('静态壁纸已保存，共享缓存同步待重试：'+(message.error||'未知错误'),true,libraryNotice);}
  else if (message.event === 'library-first-run-started') {
    showNotice('正在自动扫描游戏库；仅首次打开时执行，页面保持可操作。', false, libraryNotice);
  // Detached workers can publish a snapshot sampled before a completed user write.
  // Coalesce their notifications into the current FIFO state read, never apply that old payload.
  } else if (message.event === 'library-first-run-scan-complete' || message.event === 'library-first-run-complete') {
    if (workspaceRefreshRequested(message)) scheduleSilentRefresh({advisory:true});
    showNotice(`首次目录扫描完成${Number.isFinite(Number(message.rootCount)) ? `，发现 ${Number(message.rootCount)} 个游戏库目录` : ''}；SteamID、封面和壁纸仍在后台识别。`, false, libraryNotice);
  } else if (message.event === 'library-first-run-error') {
    showNotice(message.error || '首次自动扫描未完成，可手动点击“扫描游戏库”重试。', true, libraryNotice);
  } else if (message.event === 'library-scan-complete') {
    if (workspaceRefreshRequested(message)) scheduleSilentRefresh({advisory:true});
    showNotice('目录扫描已完成；页面保持可操作。', false, libraryNotice);
  } else if (message.event === 'library-plan-refreshed') {
    // The local scan and Steam plan are intentionally separate phases.  A
    // slow/disconnected Steam install may delay this event, but must never
    // delay the library page or consume foreground input.
    if (workspaceRefreshRequested(message)) scheduleSilentRefresh({advisory:true,preserveWaiting:true});
  } else if (message.event === 'scrape-queue-started') {
    clearNotice(libraryNotice);
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      manualRefreshProgress = {
        phase: 'running',
        current: 0,
        total: Number(message.total || message.scrape?.total || 0),
        round: Number(message.round || message.scrape?.round || 1),
        roundLabel: message.roundLabel || message.scrape?.roundLabel || '第一轮',
        roundCurrent: Number(message.roundCurrent || message.scrape?.roundCurrent || 0),
        roundTotal: Number(message.roundTotal || message.scrape?.roundTotal || message.total || 0)
      };
      renderArtworkRefreshControl();
      setScrapeProgressToast(scrapeProgressText(manualRefreshProgress));
    }
  } else if (message.event === 'scrape-round-started') {
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      manualRefreshProgress = {
        ...manualRefreshProgress,
        phase: 'running',
        round: Number(message.round || 1),
        roundLabel: message.roundLabel || (Number(message.round) === 2 ? '第二轮' : '第一轮'),
        roundCurrent: Number(message.roundCurrent || 0),
        roundTotal: Number(message.roundTotal || 0)
      };
      renderArtworkRefreshControl();
      setScrapeProgressToast(scrapeProgressText(manualRefreshProgress));
    }
  } else if (message.event === 'scrape-progress') {
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      const current = Number(message.current);
      const total = Number(message.total);
      manualRefreshProgress = {
        phase: message.status === 'paused' ? 'paused' : 'running',
        current: Number.isFinite(current) ? Math.max(manualRefreshProgress.current, current) : manualRefreshProgress.current,
        total: Number.isFinite(total) ? total : manualRefreshProgress.total,
        round: Number(message.round || manualRefreshProgress.round || 1),
        roundLabel: message.roundLabel || (Number(message.round) === 2 ? '第二轮' : (manualRefreshProgress.roundLabel || '第一轮')),
        roundCurrent: Number.isFinite(Number(message.roundCurrent)) ? Number(message.roundCurrent) : manualRefreshProgress.roundCurrent,
        roundTotal: Number.isFinite(Number(message.roundTotal)) ? Number(message.roundTotal) : manualRefreshProgress.roundTotal
      };
      renderArtworkRefreshControl();
      setScrapeProgressToast(scrapeProgressText(manualRefreshProgress));
    }
    if (message.status === 'ready' || message.status === 'failed') scheduleSilentRefresh();
  } else if (message.event === 'scrape-complete') {
    if (busyOwner?.kind !== 'scrape') setBusy(false);
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      const total = Number(message.total);
      const current = Number(message.current);
      manualRefreshProgress = {
        phase: 'completed',
        current: Number.isFinite(current) ? current : manualRefreshProgress.current,
        total: Number.isFinite(total) ? total : manualRefreshProgress.total,
        round: manualRefreshProgress.round || 1,
        roundLabel: manualRefreshProgress.roundLabel || '第一轮',
        roundCurrent: manualRefreshProgress.roundCurrent || 0,
        roundTotal: manualRefreshProgress.roundTotal || 0
      };
      renderArtworkRefreshControl();
    }
    scheduleSilentRefresh();
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      const items = Object.values(message.scrape?.items || {});
      const success = items.filter(item => item?.status === 'ready').length;
      const unresolved = items.filter(item => ['identity-failed', 'failed', 'not-ready', 'deferred-manual', 'skipped-already-attempted', 'artwork-fallback-ready'].includes(item?.status)).length;
      const total = Number(message.total || items.length || 0);
      const detail = unresolved > 0
        ? `手动刷新结束：成功 ${success}/${total}，仍需处理 ${unresolved} 个`
        : (total > 0 ? `手动刷新完成：${success}/${total} 个已补齐 SteamID、封面和壁纸` : '手动刷新：当前没有需要处理的项目');
      finishScrapeProgressToast(detail, unresolved > 0);
    } else {
      showNotice('后台更新已完成。', false, libraryNotice);
    }
  } else if (message.event === 'scrape-paused') {
    if (busyOwner?.kind !== 'scrape') setBusy(false);
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      manualRefreshProgress = {
        phase: 'paused',
        current: Number.isFinite(Number(message.current)) ? Number(message.current) : manualRefreshProgress.current,
        total: Number.isFinite(Number(message.total)) ? Number(message.total) : manualRefreshProgress.total,
        round: Number(message.round || manualRefreshProgress.round || 1),
        roundLabel: message.roundLabel || manualRefreshProgress.roundLabel || '第一轮',
        roundCurrent: Number.isFinite(Number(message.roundCurrent)) ? Number(message.roundCurrent) : manualRefreshProgress.roundCurrent,
        roundTotal: Number.isFinite(Number(message.roundTotal)) ? Number(message.roundTotal) : manualRefreshProgress.roundTotal
      };
      renderArtworkRefreshControl();
    }
    scheduleSilentRefresh();
    if (String(message.scrape?.mode || '') === 'manual-refresh') {
      finishScrapeProgressToast('手动刷新已暂停；已完成项目保留。', false);
    } else {
      showNotice('识别任务已停止；已完成项目保留。', false, libraryNotice);
    }
  } else if (message.event === 'library-open-cancelled') {
    scheduleSilentRefresh();
    showNotice('打开游戏库的后台扫描已取消；当前页面仍可继续操作。', false, libraryNotice);
  } else if (message.event === 'manual-identify-started') {
    if (!manualIdentifyEventMatches(message)) return;
    showNotice('名称与 ID 已保存，正在后台补齐 Steam/IGDB 身份和素材；页面保持可操作。', false, libraryNotice);
  } else if (message.event === 'manual-identify-complete') {
    if (!manualIdentifyEventMatches(message)) return;
    scheduleSilentRefresh();
    if (!editDraft && selectedActionGame && normalizedUiPath(selectedActionGame.primaryExecutable) === normalizedUiPath(message.executable || '')) {
      const refreshed = mergedGames().find(item => normalizedUiPath(item.primaryExecutable) === normalizedUiPath(message.executable || ''));
      if (refreshed) {
        selectedActionGame = refreshed;
        $('#edit-title').textContent = gameDisplayName(refreshed);
        $('#artwork-search-hint').textContent = libraryText(`搜索词：${artworkSearchQuery(refreshed)}（优先产品名称，其次 EXE）`);
        renderArtworkDraft();
      }
    }
    const status = String(message.identityStatus || '');
    if (status === 'ready') {
      showNotice('Steam 身份已确认；缺失素材继续在后台补齐。', false, libraryNotice);
    } else if (status === 'metadata-verified') {
      showNotice('游戏资料已确认；Steam 身份仍待确认，素材继续在后台补齐。', false, libraryNotice);
    } else if (status === 'pending-network' || status === 'network-pending') {
      showNotice('网络补齐暂未完成；名称与 ID 已保留，可稍后再次搜索。', false, libraryNotice);
    } else {
      showNotice(message.error || '身份尚未确认；名称与 ID 已保留，可稍后再次搜索。', true, libraryNotice);
    }
  } else if (message.event === 'manual-identify-failed') {
    if (!manualIdentifyEventMatches(message)) return;
    scheduleSilentRefresh();
    showNotice(message.cancelled ? '已暂停后台手动识别；名称与 ID 保留，可稍后再次搜索。' : '网络补齐暂未完成；名称与 ID 已保留，可稍后再次搜索。', false, libraryNotice);
  } else if (message.event === 'manual-identify-busy') {
    showNotice('后台识别任务正在合并，当前编辑仍可继续。', false, libraryNotice);
  } else if (['identity-search-started','identity-search-complete','identity-search-failed'].includes(message.event)) {
    consumeIdentitySearchEvent(message);
  } else if (message.event === 'scrape-error' || message.event === 'library-open-error') {
    if (message.event === 'scrape-error' && busyOwner?.kind !== 'scrape') setBusy(false);
    if (message.event === 'scrape-error' && String(message.scrape?.mode || '') === 'manual-refresh') {
      manualRefreshProgress = {
        ...manualRefreshProgress,
        phase: 'failed',
        current: manualRefreshProgress.current,
        total: manualRefreshProgress.total
      };
      renderArtworkRefreshControl();
      finishScrapeProgressToast(message.error || '后台任务失败', true);
    } else {
      showNotice(message.error || '后台任务失败', true, libraryNotice);
    }
  } else if (message.event === 'network-wake-started') {
    showNotice('网络恢复任务已后台启动，页面保持可操作。', false, libraryNotice);
  } else if (message.event === 'network-wake-complete') {
    scheduleSilentRefresh();
    showNotice(message.planPending ? '网络恢复已完成，计划正在后台刷新。' : '网络恢复任务已完成。', false, libraryNotice);
  } else if (message.event === 'network-plan-refreshed') {
    if (workspaceRefreshRequested(message)) scheduleSilentRefresh({advisory:true,preserveWaiting:true});
  } else if (message.event === 'network-wake-cancelled') {
    scheduleSilentRefresh();
    showNotice('网络恢复已取消；当前缓存和页面状态保留，可稍后重试。', false, libraryNotice);
  } else if (message.event === 'network-wake-error') {
    showNotice(message.error || '网络恢复任务暂未完成，可稍后重试。', false, libraryNotice);
  } else if (message.event === 'directory-change-detected') clearNotice(libraryNotice);
  else if (message.event === 'network-restored') clearNotice(libraryNotice);
  else if (message.event === 'host-error') showNotice(message.error || '宿主错误', true);
});

const updateSteamArtworkButton = (() => {
  const button = document.createElement('button');
  button.id = 'update-steam-artwork-button';
  button.type = 'button';
  button.className = 'button ghost hidden';
  button.innerHTML = libraryControls(`修复Steam素材 <span class="count-label">${formatSelectedCount(0)}</span>`);
  $('#commit-button')?.before(button);
  return button;
})();
function syncUpdateSteamArtworkButton() {
  if (!updateSteamArtworkButton) return;
  const visible = activeTab === 'in-steam';
  const count = visible ? selectedConfirmedBatchSteamCards().size : 0;
  updateSteamArtworkButton.classList.toggle('hidden', !visible);
  updateSteamArtworkButton.disabled = !visible || count === 0;
  updateSteamArtworkButton.innerHTML = libraryControls(`修复Steam素材 <span class="count-label">${formatSelectedCount(count)}</span>`);
}
let steamArtworkRequestInFlight = false;
async function requestSteamArtworkRepair(selected, editorOwner = null, afterSave = false, batchCards = null, withFeedback = false, submit = bindWorkspaceActionInvoke()) {
  if (steamArtworkRequestInFlight && steamActionContextCurrent(steamArtworkRequestInFlight)) return;
  const context = captureSteamActionContext();
  const page=librarySidebarState()?.page,tab=activeTab;
  const origin=editorOwner?$('#edit-modal'):null;
  if(activeWorkspaceModal()!==origin||workspaceDropdownCurrent(openWorkspaceDropdownState)||!busy.classList.contains('hidden'))return;
  const samePage=()=>steamActionContextCurrent(context)&&librarySidebarState()?.page===page&&activeTab===tab&&(!editorOwner||editorOwner.current());
  const current = () => samePage() && (!editorOwner || canRepairEditorSteamArtwork()) &&
    (!batchCards || batchSteamCardsCurrent(batchCards));
  if (!selected.length) return showNotice('请先选择已加入 Steam 的游戏。', true, libraryNotice);
  if (!current()) return;
  steamArtworkRequestInFlight = context;
  let intent=null,submitted=false;
  const retire=()=>{if(intent&&librarySteamCardCommitFeedback===intent)librarySteamCardCommitFeedback=null;intent=null;};
  const acceptFeedback=()=>{
    retire();
    if(!context.dataRoot||!current()||!libraryRenderAllowed())return;
    const pending={sequence:++librarySteamCardCommitSequence,artworkCurrent:()=>steamArtworkRequestInFlight===context&&samePage()&&
      activeWorkspaceModal()===(submitted?busy:origin)&&!workspaceDropdownCurrent(openWorkspaceDropdownState)};
    if(libraryInteractionMessage('librarySteamCardCommitFeedback',{sequence:pending.sequence,committed:false}))
      librarySteamCardCommitFeedback=intent=pending;
  };
  try {
    if(withFeedback&&!afterSave)acceptFeedback();
    const preflight = await submit('steamCommitPreflight');
    if (!current()) {
      if(batchCards&&steamActionContextCurrent(context))showNotice('Steam 卡片状态已变化，未同步素材。请刷新后重新选择。',true,libraryNotice);
      return;
    }
    applySteamRuntimeState(preflight);
    const steamClient = captureSteamClient(preflight);
    let forceCloseSteam = false;
    if (preflight?.steamRunning === true) {
      retire();
      if (!steamClient) throw new Error('无法确认 Steam 实例身份，未请求关闭或更新，请重新检测。');
      const accepted = await askConfirm(afterSave ? '素材已保存，尚未同步' : 'Steam 正在运行',
        '同步素材需要先退出 Steam。确认后会请求 Steam 正常退出，并更新已有卡片的素材；完成后由你手动启动 Steam。',
        '关闭 Steam 并更新', { current: () => current() && steamClientCurrent(steamClient), onUserAccept:acceptFeedback });
      if (!accepted || !current()) return;
      if (!steamClientCurrent(steamClient)) throw new Error('Steam 实例或电源状态已变化，请重新确认更新。');
      forceCloseSteam = true;
    } else if (afterSave && preflight?.steamRunning === false) {
      if (!await askConfirm('素材已保存','同步到各账户已有的 Steam 卡片？','同步 Steam 素材',{current,onUserAccept:acceptFeedback}) || !current()) return;
    }
    if (preflight?.steamRunning !== true && preflight?.steamRunning !== false) throw new Error('无法确认 Steam 是否已关闭，未更新，请重新检测。');
    if(!current()||activeWorkspaceModal()!==origin||workspaceDropdownCurrent(openWorkspaceDropdownState)||!busy.classList.contains('hidden'))return;
    const target = { selectionMode: 'all-steam-accounts', selectedGameDirectories: selected };
    if (editorOwner) target.expectedPrimaryExecutable = editorOwner.primaryExecutable;
    if (batchCards) target.expectedArtworkPrimaries = [...batchCards].map(([gameDirectory, identity]) =>
      ({gameDirectory, primaryExecutable:JSON.parse(identity)[0]}));
    if (forceCloseSteam) { target.forceCloseSteam = true; target.steamClient = steamClient; }
    submitted=true;
    await runBusy('refreshSteamArtwork', '正在修复 Steam 素材', forceCloseSteam
      ? '正在关闭 Steam、备份并更新封面/壁纸；完成后由你手动启动 Steam。'
      : '正在备份并更新已选择游戏的 Steam 封面/壁纸。', target,
      forceCloseSteam ? 'Steam 素材已写入并校验。请重新打开 Steam 查看。' : 'Steam 素材已写入并校验。',
      result=>{
        if(intent&&librarySteamCardCommitFeedback===intent&&intent.artworkCurrent()&&libraryRenderAllowed()&&!cancelInFlight&&
           typeof result.dataRoot==='string'&&normalizedUiPath(result.dataRoot)===context.dataRoot&&
           result.steamArtworkWriteConfirmed===true&&Number.isSafeInteger(result.steamArtworkFilesRepaired)&&result.steamArtworkFilesRepaired>0&&
           result.steamArtworkPartial===false&&result.steamArtworkCoverageIncomplete===false){
          const sequence=intent.sequence;retire();
          libraryInteractionMessage('librarySteamCardCommitFeedback',{sequence,committed:true});
        }
        if(editorOwner)applyJoinedEditorArtworkRepair(result,editorOwner);
      },undefined,undefined,submit);
  } catch (error) { if (current()) showSteamArtworkNotice(error?.message || String(error), true, context.dataRoot); }
  finally { retire();if (steamArtworkRequestInFlight === context) steamArtworkRequestInFlight = false; }
}
function requestBatchSteamArtworkRepair(withFeedback=false) {
  if(!workspaceInputTarget(updateSteamArtworkButton))return;
  const cards=selectedConfirmedBatchSteamCards();
  return requestSteamArtworkRepair([...cards.keys()],null,false,cards,withFeedback);
}
updateSteamArtworkButton.addEventListener('click',event=>requestBatchSteamArtworkRepair(workspaceTouchFeedback(event,event.currentTarget)));
function requestEditorSteamArtworkRepair(afterSave = false,withFeedback = false,submit = bindWorkspaceActionInvoke()) {
  if (!canRepairEditorSteamArtwork()||(!afterSave&&!workspaceInputTarget($('#edit-repair-steam-artwork')))) return;
  const game=selectedActionGame,epoch=editPresentationEpoch;
  const key=keyFor(game),executable=normalizedUiPath(game.primaryExecutable),dataRoot=normalizedUiPath(snapshot.dataRoot);
  const current=()=>epoch===editPresentationEpoch&&dataRoot===normalizedUiPath(snapshot.dataRoot)&&!$('#edit-modal').classList.contains('hidden')&&
    editDraft?.game===selectedActionGame&&keyFor(selectedActionGame||{})===key&&normalizedUiPath(selectedActionGame?.primaryExecutable)===executable&&
    (!afterSave||libraryRenderAllowed());
  return requestSteamArtworkRepair([game.gameDirectory],{key,executable,current,primaryExecutable:game.primaryExecutable,card:joinedArtworkCardKey(game.steam)},afterSave,null,withFeedback,submit);
}
$('#edit-repair-steam-artwork').addEventListener('click',event=>requestEditorSteamArtworkRepair(false,workspaceTouchFeedback(event,event.currentTarget)));

// Build the visible editor dropdowns before the first startup snapshot so a
// fast controller A/方向键 press cannot land on a native select during the
// initial render race.
ensureNativeSteamTab();
upgradeEditDropdowns();

startSteamRuntimeWatch();

// Returning from Steam after signing in rechecks accounts once. Coalesce
// requests and rate-limit focus churn instead of adding another polling loop.
window.addEventListener('focus', () => {
  if (steamAccountDiscovery || steamAccountRequest) void refreshSteamAccountDiscovery();
});

// Startup is a fast local snapshot refresh, not a user-cancellable task. Keep
// it invisible and non-blocking; only explicit refresh/add/search operations
// use the busy overlay and B/Escape cancellation path.
invoke('startup', {advisoryRefreshProtocol:1,advisoryMediaProgressProtocol:1}).then(async result => {
  snapshot = result;
  renderEntry();
  await openLibraryView();
}).catch(showError);








// Static and dynamic are two variants of the existing wallpaper slot.
let sharedWallpaperBusy=false;
let sharedWallpaperPreviewChoice=null;
function sharedWallpaperMode(){
  if(sharedWallpaperPreviewChoice?.key===keyFor(selectedActionGame||{}))return sharedWallpaperPreviewChoice.mode;
  const entry=selectedActionGame?.gameMedia;
  if(entry?.wallpaperMode==='static'||entry?.wallpaperMode==='dynamic')return entry.wallpaperMode;
  return entry?.dynamicPreviewUrl||(entry?.asset?.kind==='video'&&entry.previewUrl)?'dynamic':'static';
}
function confirmedMediaAppId(game){return isNativeSteamGame(game)?formalSteamAppId(game):(isSteamReady(game)?String(game?.steam?.steamStoreAppId||game?.steam?.storefrontAppId||game?.steam?.appId||''):'');}
function sharedWallpaperSearchAppId(game=selectedActionGame){
  // The editable field is authoritative, including an intentionally empty or
  // invalid value. Native Steam IDs remain tied to their manifest.
  if(isNativeSteamGame(game)||game?.mediaOnly)return String(formalSteamAppId(game)||'');
  return editDraft?.game===game?draftSteamId():String(formalSteamAppId(game)||'');
}
function sharedWallpaperTarget(game){return game?.gameMedia||{appId:Number(confirmedMediaAppId(game))||0,name:gameDisplayName(game),executable:game.primaryExecutable||'',verified:Boolean(confirmedMediaAppId(game))};}
async function prepareSharedWallpaperPreview(game){
  const owner=captureSharedWallpaperWrite(game);if(!owner)return;
  const epoch=editPresentationEpoch,pageEpoch=silentRefreshEpoch;
  const current=()=>!silentRefreshClosed&&pageEpoch===silentRefreshEpoch&&epoch===editPresentationEpoch&&owner.dataRoot===normalizedUiPath(snapshot.dataRoot)&&selectedActionGame&&keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===owner.executable;
  try{
    const entry=await invoke('mediaCreate',owner.target);if(!current())return;
    const selected=selectedActionGame.gameMedia;
    if(selected?.key&&selected.key!==owner.entry?.key&&selected.key!==entry?.key)return;
    if(selected?.key&&Number(selected.appId||0)!==Number(owner.target.appId||0))return;
    // Opening the editor uses the same current-record fence as a completed
    // media write, including first registration and immutable preview URLs.
    settleSharedWallpaperWrite(owner,entry,owner.target,true);
  }catch(error){if(current())showError(error,libraryNotice);}
}
function syncSharedWallpaperPreviewActivity(){
  const video=document.querySelector('#artwork-wallpaper-preview video');if(!video)return;
  if(!libraryRenderAllowed()||$('#edit-modal').classList.contains('hidden')){if(!video.paused)video.pause();}
  else if(video.paused)void video.play().catch(()=>{});
}
window.addEventListener('blur',syncSharedWallpaperPreviewActivity);
window.addEventListener('focus',resumeEditorArtworkPresentation);
window.addEventListener('pageshow',resumeEditorArtworkPresentation);
document.addEventListener('visibilitychange',resumeEditorArtworkPresentation);
function stopSharedWallpaperPreview(){const video=document.querySelector('#artwork-wallpaper-preview video');if(video){video.pause();video.removeAttribute('src');video.load();}}
const WALLPAPER_DEFAULT_PLAYBACK={start:8,end:38,fit:'cover'};
const sharedWallpaperPendingPlayback=new Map();
let sharedWallpaperActivePlayback=null;
function sameWallpaperPlayback(a,b){
  return Boolean(a&&b&&Number.isFinite(a.start)&&Number.isFinite(a.end)&&a.start===b.start&&a.end===b.end&&
    (a.fit==='cover'||a.fit==='contain')&&a.fit===b.fit&&(a.startMode??'random')===(b.startMode??'random')&&
    (a.startMode===undefined||a.startMode==='random'||a.startMode==='from-start')&&b.startMode!==null);
}
function sameWallpaperWriteOwner(a,b){
  return a&&b&&a.key===b.key&&a.executable===b.executable&&a.dataRoot===b.dataRoot;
}
function sameWallpaperPlaybackBinding(a,b){
  return a?.key&&a.key===b?.key&&!b.deleted&&a.appId===b.appId;
}
function advanceWallpaperPlayback(pending,entry,accepted){
  const before=pending.owner.entry;
  if(!sameWallpaperPlaybackBinding(before,entry)||!Number.isSafeInteger(before.bindingRevision)||
    !Number.isSafeInteger(entry.bindingRevision)||entry.bindingRevision<before.bindingRevision)return false;
  const ownPredecessor=accepted&&pending.predecessor===accepted&&
    sameWallpaperPlayback(entry.playback,accepted.playback);
  if(!ownPredecessor&&!sameWallpaperPlayback(before.playback??WALLPAPER_DEFAULT_PLAYBACK,entry.playback??WALLPAPER_DEFAULT_PLAYBACK))return false;
  pending.owner.entry=entry;
  return true;
}
// Old hosts return a durable media receipt without mapped preview URLs.
// Reuse a preview only when its exact immutable asset descriptor is unchanged.
function retainSharedWallpaperPreviews(owner,receipt){
  const previous=owner.entry;
  if(!previous||!receipt||previous.key!==receipt.key||Number(previous.appId||0)!==Number(receipt.appId||0))return receipt;
  const next={...receipt};
  const inherit=(field,prior,asset)=>{if(!next[field]&&previous[field]&&prior?.id&&asset?.id===prior.id&&JSON.stringify(prior)===JSON.stringify(asset))next[field]=previous[field];};
  for(const slot of ['dynamic','static'])inherit(slot+'PreviewUrl',previous.assets?.[slot],next.assets?.[slot]);
  inherit('previewUrl',previous.asset,next.asset);
  return next;
}
function captureSharedWallpaperWrite(game=selectedActionGame){
  if(!game)return null;
  return {key:keyFor(game),executable:normalizedUiPath(game.primaryExecutable||''),dataRoot:normalizedUiPath(snapshot.dataRoot),target:{...sharedWallpaperTarget(game)},entry:game.gameMedia?{...game.gameMedia}:null,submit:bindWorkspaceActionInvoke()};
}
function pendingSharedWallpaperPlayback(game=selectedActionGame){
  if(!game||!sharedWallpaperActivePlayback&&!sharedWallpaperPendingPlayback.size)return null;
  const key=keyFor(game),executable=normalizedUiPath(game.primaryExecutable||''),dataRoot=normalizedUiPath(snapshot.dataRoot);
  const current=pending=>pending?.owner.key===key&&pending.owner.executable===executable&&pending.owner.dataRoot===dataRoot;
  const queued=sharedWallpaperPendingPlayback.get(key);
  return current(queued)?queued.playback:current(sharedWallpaperActivePlayback)?sharedWallpaperActivePlayback.playback:null;
}
function presentSharedWallpaperEditor(previewOnly=false){
  if(!libraryRenderAllowed()){editorArtworkRenderPending=true;return;}
  try{if(previewOnly)renderSharedWallpaperPreview();else renderArtworkDraft();}
  catch(error){editorArtworkRenderPending=true;reportUiError('shared-wallpaper-editor-presentation',error);}
}
function settleSharedWallpaperWrite(owner,receipt,submitted,previewOnly=false){
  const expected=owner.entry||owner.target,revision=Number(receipt?.bindingRevision);
  if(!receipt?.key||submitted?.key&&receipt.key!==submitted.key||expected?.key&&receipt.key!==expected.key||Number(receipt.appId||0)!==Number(expected?.appId||0)||!Number.isSafeInteger(revision)||revision<Number(submitted?.bindingRevision||expected?.bindingRevision||0))throw new Error('壁纸操作没有返回有效的游戏回执，请刷新后确认。');
  if(owner.dataRoot!==normalizedUiPath(snapshot.dataRoot))return false;
  const known=snapshot.gameMedia?.entries?.[receipt.key];
  // A completed write may already be superseded by a newer snapshot. It still
  // succeeded, but cannot resurrect a removal or rebind another media record.
  if(!known&&owner.target?.key||known&&(known.key!==receipt.key||known.deleted||Number(known.appId||0)!==Number(receipt.appId||0)))return false;
  let entry=known&&Number(known.bindingRevision||0)>revision?known:retainSharedWallpaperPreviews(owner,receipt);
  const selected=previewOnly?selectedActionGame?.gameMedia:null;
  if(selected?.key===entry.key&&Number(selected.appId||0)===Number(entry.appId||0)&&Number.isSafeInteger(Number(selected.bindingRevision))&&Number(selected.bindingRevision)>Number(entry.bindingRevision||0))entry=selected;
  snapshot.gameMedia||={entries:{}};snapshot.gameMedia.entries||={};snapshot.gameMedia.entries[entry.key]=entry;
  applySharedWallpaperWrite(owner,entry,previewOnly);return true;
}
function applySharedWallpaperWrite(owner,entry,previewOnly=false){
  owner.entry=entry;
  const queued=sharedWallpaperPendingPlayback.get(owner.key);
  if(sameWallpaperWriteOwner(queued?.owner,owner))advanceWallpaperPlayback(queued,entry);
  if(selectedActionGame&&keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===owner.executable&&(!selectedActionGame.gameMedia?.key||selectedActionGame.gameMedia.key===entry.key)){selectedActionGame.gameMedia=entry;presentSharedWallpaperEditor(previewOnly);}
}
function wallpaperEffectiveRange(video,playback){
  const duration=Number(video.duration);if(!Number.isFinite(duration)||duration<=0)return {start:0,end:0};
  const requested=Math.max(0,Number(playback?.start)||0),length=Number(playback?.end)>requested?Number(playback.end)-requested:0;
  // Match the shared Steam player: preserve the full loop for short default clips.
  const shortDefault=requested===WALLPAPER_DEFAULT_PLAYBACK.start&&Number(playback?.end)===WALLPAPER_DEFAULT_PLAYBACK.end&&duration<=requested*2;
  const start=playback?.startMode!=='from-start'&&!shortDefault&&requested<duration-1?requested:0;return {start,end:length?Math.min(duration,start+length):duration};
}
function applyWallpaperPreviewRange(video){
  if(!selectedActionGame||!video.isConnected||document.querySelector('#artwork-wallpaper-preview video')!==video)return;
  if(!libraryRenderAllowed()){editorArtworkRenderPending=true;return;}
  const requested=pendingSharedWallpaperPlayback()||selectedActionGame?.gameMedia?.playback||WALLPAPER_DEFAULT_PLAYBACK;
  const range=wallpaperEffectiveRange(video,requested);
  if(video.readyState>=1){
    const mode=requested.startMode==='from-start'?'from-start':'random';
    const changed=video.dataset.wallpaperStartMode!==mode;
    if(changed)video.dataset.wallpaperStartMode=mode;
    if((changed&&mode==='from-start'&&video.currentTime!==0)||video.currentTime<range.start||range.end>range.start&&video.currentTime>=range.end)video.currentTime=range.start;
  }
  const hint=document.getElementById('shared-wallpaper-duration-hint');if(hint&&Number.isFinite(video.duration)){const text='本片播放约 '+Math.max(1,Math.round(range.end-range.start))+' 秒';if(hint.textContent!==libraryText(text))hint.textContent=libraryText(text);const trigger=workspaceDropdownForSelect(document.getElementById('shared-wallpaper-length'))?.trigger;const title='播放时长 · '+text;if(trigger&&trigger.title!==libraryText(title))trigger.title=libraryText(title);}
}
function setWallpaperSelect(select,value,label){
  if(!select)return;const text=String(value);let added=false;
  if(![...select.options].some(option=>option.value===text)){const option=document.createElement('option');option.value=text;option.textContent=libraryText(label);option.dataset.custom='true';select.appendChild(option);added=true;}
  if(select.value!==text||added){select.value=text;refreshWorkspaceDropdown(select);}
}
function sharedWallpaperPreviewUrl(entry,slot){
  if(entry.deleted||entry.deletedSlots?.[slot]||entry[slot+'Ready']===false)return '';
  const selected=entry.asset?.kind===(slot==='dynamic'?'video':'image')?entry.asset:null;
  const asset=entry.assets?.[slot]||selected,invalid=entry.invalidSlots?.[slot];
  if(invalid&&(!asset?.id||invalid===asset.id))return '';
  return entry[slot+'PreviewUrl']||(selected?entry.previewUrl:'')||'';
}
function renderSharedWallpaperPreview(){
  renderSharedWallpaperDownloadStatus();
  if(!selectedActionGame)return;
  if(!libraryRenderAllowed()){editorArtworkRenderPending=true;return;}
  const target=document.getElementById('artwork-wallpaper-preview');if(!target)return;
  const entry=selectedActionGame.gameMedia||{},mode=sharedWallpaperMode(),actualHeight=Number(entry.assets?.dynamic?.selectedHeight||0);
  setEditorArtworkAccess(target,'wallpaper',editorArtworkActionAvailable('wallpaper',mode));
  const videoUrl=mode==='dynamic'?sharedWallpaperPreviewUrl(entry,'dynamic'):'';
  const title=videoUrl&&actualHeight>0?'当前动态壁纸：'+actualHeight+'p':'';if(target.title!==libraryText(title))target.title=libraryText(title);
  for(const button of document.querySelectorAll('[data-shared-wallpaper-mode]')){const pressed=String(button.dataset.sharedWallpaperMode===mode);if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);}
  const requested=pendingSharedWallpaperPlayback()||entry.playback||WALLPAPER_DEFAULT_PLAYBACK;
  const start=Number(requested.start)||0,length=Number(requested.end)>start?Number(requested.end)-start:0;
  const startMode=requested.startMode==='from-start'?'from-start':'random';
  setWallpaperSelect(document.getElementById('shared-wallpaper-start-mode'),startMode,startMode==='random'?'随机播放':'从头播放');
  const skip=document.getElementById('shared-wallpaper-skip');
  if(skip){
    const fromStart=startMode==='from-start';
    if(skip.disabled!==fromStart){skip.disabled=fromStart;refreshWorkspaceDropdown(skip);}
    setWallpaperSelect(skip,fromStart?0:start,fromStart?'不跳过':start+' 秒');
  }
  setWallpaperSelect(document.getElementById('shared-wallpaper-length'),length,length?length+' 秒':'完整播放');
  if(mode==='dynamic'){
    const url=videoUrl;
    if(url){
      const projection=editorArtworkProjection('video',url),old=target.querySelector('video');
      if(target._editorArtworkProjection===projection&&old?.getAttribute('src')===url){const fit=entry.playback?.fit||'cover';if(old.style.objectFit!==fit)old.style.objectFit=fit;applyWallpaperPreviewRange(old);syncSharedWallpaperPreviewActivity();return;}
      if(old){old.pause();old.removeAttribute('src');old.load();}
      target._editorArtworkProjection=projection;target._deferredArtworkError=null;target._artworkFallbackToken=null;
      const video=document.createElement('video');
      video.addEventListener('error',()=>{
        if(video.parentNode!==target||video.getAttribute('src')!==url||target._editorArtworkProjection!==projection)return;
        video.dataset.previewFailed='true';
        video.hidden=true;
        const hint=document.createElement('span');hint.className='artwork-empty';
        hint.textContent=libraryText('预览加载失败，请再按一次“动态壁纸”重试');
        target.appendChild(hint);
      },{once:true});
      video.src=url;video.muted=true;video.loop=true;video.playsInline=true;video.autoplay=libraryRenderAllowed();video.preload='metadata';video.setAttribute('aria-label',libraryText('动态壁纸预览'));video.style.objectFit=entry.playback?.fit||'cover';video.addEventListener('loadedmetadata',()=>applyWallpaperPreviewRange(video));video.addEventListener('timeupdate',()=>applyWallpaperPreviewRange(video));target.replaceChildren(video);
    }else{
      // The host may still map URLs for retained or invalid assets.
      const unavailable=!entry.deleted&&!entry.deletedSlots?.dynamic&&Boolean(entry.assets?.dynamic||entry.asset?.kind==='video'||entry.dynamicPreviewUrl);
      const fallback=unavailable?sharedWallpaperPreviewUrl(entry,'static'):'';
      if(fallback)replaceEditorArtworkMarkup(target,'dynamic-static-fallback',`<img src="${escapeHtml(fallback)}" alt="静态壁纸预览">`);
      else if(unavailable)replaceEditorArtworkMarkup(target,'dynamic-unavailable','<span class="artwork-empty">当前动态壁纸无法预览</span>');
      else replaceEditorArtworkMarkup(target,'dynamic-empty','<span class="artwork-empty">'+libraryText('暂无动态壁纸，按 A 可替换或重新下载')+'</span>');
    }
  }else if(artworkDraft.dirty.wallpaper&&!selectedActionGame.mediaOnly){
    replaceEditorArtworkMarkup(target,'slot:wallpaper',artworkSlotMarkup(artworkDraft.wallpaper,'wallpaper'),'wallpaper');
  }else if(entry.deletedSlots?.static){
    replaceEditorArtworkMarkup(target,'shared-static-deleted',artworkSlotMarkup({state:'deleted'},'wallpaper'));
  }else if(sharedWallpaperPreviewUrl(entry,'static')&&entry.staticPreviewUrl&&(!artworkDraft.wallpaper?.asset||selectedActionGame.mediaOnly||entry.manualSlots?.static)){
    replaceEditorArtworkMarkup(target,'shared-image',`<img src="${escapeHtml(entry.staticPreviewUrl)}" alt="静态壁纸预览">`);
  }else replaceEditorArtworkMarkup(target,'slot:wallpaper',artworkSlotMarkup(artworkDraft.wallpaper,'wallpaper'),'wallpaper');
}
function sendLibraryPlaybackFeedback(sequence,committed){
  try{
    window.chrome.webview.postMessage({id:0,command:'libraryPlaybackFeedback',arguments:{sequence,committed}});
    return true;
  }catch{return false;}
}
function libraryPlaybackInputCurrent(intent){
  return intent.epoch === editPresentationEpoch && intent.draft === editDraft && libraryRenderAllowed() &&
    activeWorkspaceModal() === intent.modal && (intent.modal.id !== 'edit-modal' || !workspaceDropdownCurrent(openWorkspaceDropdownState)) &&
    (!intent.owner.target.key || sameWallpaperPlaybackBinding(intent.owner.target,selectedActionGame?.gameMedia)) &&
    sameWallpaperWriteOwner(intent.owner, { key:keyFor(selectedActionGame), executable:normalizedUiPath(selectedActionGame?.primaryExecutable),
      dataRoot:normalizedUiPath(snapshot.dataRoot) });
}
function beginLibraryPlaybackFeedback(withFeedback,owner,modal){
  libraryPlaybackFeedback=null;
  if(!libraryPlaybackFeedbackAvailable||!withFeedback)return null;
  const intent={sequence:++libraryPlaybackFeedbackSequence,draft:editDraft,owner,modal,epoch:editPresentationEpoch};
  if(!libraryPlaybackInputCurrent(intent))return null;
  return sendLibraryPlaybackFeedback(intent.sequence,false)?libraryPlaybackFeedback=intent:null;
}
function finishLibraryPlaybackFeedback(intent,saved){
  if(!intent||libraryPlaybackFeedback!==intent)return;
  libraryPlaybackFeedback=null;
  if(saved&&libraryPlaybackInputCurrent(intent))sendLibraryPlaybackFeedback(intent.sequence,true);
}
function queueSharedWallpaperPlayback(event){
  const owner=captureSharedWallpaperWrite();if(!owner)return;
  showSharedWallpaperPlaybackFeedback('');
  const previous=pendingSharedWallpaperPlayback()||owner.entry?.playback||WALLPAPER_DEFAULT_PLAYBACK;
  const skip=document.getElementById('shared-wallpaper-skip');
  const start=skip.disabled?Number(previous.start)||0:Number(skip.value),length=Number(document.getElementById('shared-wallpaper-length').value);
  const startMode=document.getElementById('shared-wallpaper-start-mode').value;
  const playback={start,end:length?start+length:0,fit:previous.fit||'cover',startMode};
  if(sameWallpaperPlayback(previous,playback))return;
  const active=sharedWallpaperActivePlayback;
  const predecessor=sameWallpaperWriteOwner(active?.owner,owner)?active:null;
  const feedback=beginLibraryPlaybackFeedback(event?.workspaceUserSelection,owner,$('#shared-wallpaper-playback-modal'));
  sharedWallpaperPendingPlayback.set(owner.key,{owner,playback,predecessor,feedback});
  presentSharedWallpaperEditor();
  void flushSharedWallpaperPlayback();
}
async function flushSharedWallpaperPlayback(){
  if(sharedWallpaperBusy||sharedWallpaperActivePlayback||!sharedWallpaperPendingPlayback.size)return;
  const [key,pending]=sharedWallpaperPendingPlayback.entries().next().value;sharedWallpaperPendingPlayback.delete(key);
  sharedWallpaperActivePlayback=pending;
  let saved=false,wrote=false;
  try{
    const {owner,predecessor,playback}=pending;
    const live=owner.entry?.key?snapshot.gameMedia?.entries?.[owner.entry.key]:null;
    if(owner.dataRoot!==normalizedUiPath(snapshot.dataRoot)||predecessor&&!predecessor.saved||
      owner.entry?.key&&(!live||!advanceWallpaperPlayback(pending,live,predecessor)))return;
    if(sameWallpaperPlayback((live||owner.entry)?.playback??WALLPAPER_DEFAULT_PLAYBACK,playback)) {saved=true;return;}
    saved=await updateSharedWallpaper('playback',playback,owner);
    wrote=saved;
  }
  finally{
    pending.saved=saved;
    // Later selections may contain optimistic values from this write. Do not
    // replay them after its rejection or silently accept a third-party edit.
    const queued=sharedWallpaperPendingPlayback.get(key);
    if(queued?.predecessor===pending){
      if(saved&&advanceWallpaperPlayback(queued,pending.owner.entry,pending))queued.predecessor=null;
      else {sharedWallpaperPendingPlayback.delete(key);finishLibraryPlaybackFeedback(queued.feedback,false);}
    }
    sharedWallpaperActivePlayback=null;
    finishLibraryPlaybackFeedback(pending.feedback,wrote);
    if(!saved&&!sharedWallpaperPendingPlayback.has(key)&&selectedActionGame&&keyFor(selectedActionGame)===key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===pending.owner.executable&&normalizedUiPath(snapshot.dataRoot)===pending.owner.dataRoot){
      showSharedWallpaperPlaybackFeedback('播放设置未保存，已恢复原设置。');
      presentSharedWallpaperEditor(true);
    }
    void flushSharedWallpaperPlayback();
  }
}
async function selectSharedWallpaperMode(button,withFeedback=false){
  const modal=$('#edit-modal'),mode=button?.dataset.sharedWallpaperMode;
  if((mode!=='static'&&mode!=='dynamic')||sharedWallpaperBusy||!selectedActionGame||!libraryRenderAllowed()||
     activeWorkspaceModal()!==modal||button.closest('.modal')!==modal||!workspaceInputTarget(button)||
     workspaceDropdownCurrent(openWorkspaceDropdownState))return;
  const owner=captureSharedWallpaperWrite(),changed=sharedWallpaperMode()!==mode;
  // A legacy inferred mode can still be explicitly saved, but is not a change of selection.
  if(!changed&&owner.entry?.modeExplicit===true){
    if(mode==='dynamic'){
      const preview=$('#artwork-wallpaper-preview'),video=preview?.querySelector('video');
      if(video?.error||video?.dataset.previewFailed){
        preview._editorArtworkProjection=null;
        renderSharedWallpaperPreview();
      }
      syncSharedWallpaperPreviewActivity();
    }
    return;
  }
  const feedback=beginLibraryPlaybackFeedback(withFeedback&&changed,owner,modal);
  const choice=sharedWallpaperPreviewChoice={key:owner.key,mode};
  presentSharedWallpaperEditor();
  const committed=await updateSharedWallpaper('mode',{mode},owner,choice);
  finishLibraryPlaybackFeedback(feedback,committed);
}
async function updateSharedWallpaper(action,extra={},owner=captureSharedWallpaperWrite(),modeChoice=null){
  if(sharedWallpaperBusy||!owner)return false;sharedWallpaperBusy=true;
  const epoch=editPresentationEpoch;
  try{
    const entry=owner.entry||await owner.submit('mediaCreate',owner.target);
    const next=await owner.submit('mediaEdit',{...entry,...extra,action});
    const live=snapshot.gameMedia?.entries?.[entry.key];
    const sameModeRevision=action==='mode'&&live?.bindingRevision===next?.bindingRevision;
    if(action==='mode'&&(!sameWallpaperPlaybackBinding(entry,next)||!Number.isSafeInteger(entry.bindingRevision)||
      !Number.isSafeInteger(next.bindingRevision)||next.bindingRevision!==entry.bindingRevision+1||next.wallpaperMode!==extra.mode||
      (next.modeExplicit!==undefined&&next.modeExplicit!==true)||
      sameModeRevision&&(!sameWallpaperPlaybackBinding(next,live)||live.wallpaperMode!==next.wallpaperMode||
        (live.modeExplicit===true)!==(next.modeExplicit===true))))
      throw new Error('壁纸模式未返回匹配的保存结果。');
    if(action==='playback'){
      const expected={...extra,startMode:extra.startMode??entry.playback?.startMode};
      if(!sameWallpaperPlaybackBinding(entry,next)||!Number.isSafeInteger(entry.bindingRevision)||
        !Number.isSafeInteger(next.bindingRevision)||next.bindingRevision!==entry.bindingRevision+1||
        !sameWallpaperPlayback(expected,next.playback)||live?.bindingRevision===next.bindingRevision&&
        !sameWallpaperPlayback(expected,live.playback))throw new Error('播放设置未返回匹配的保存结果。');
    }
    const settled=settleSharedWallpaperWrite(owner,sameModeRevision?live:next,entry);
    if(settled)renderCardOperationLibrary('shared-wallpaper-update-presentation');
    // A newer observed state may be useful for rendering, but is not the
    // receipt of this edit and cannot authorize feedback or a dependent write.
    if(modeChoice)return settled&&owner.entry.bindingRevision===next.bindingRevision&&owner.entry.wallpaperMode===modeChoice.mode&&
      owner.entry.modeExplicit===true&&sameWallpaperPlaybackBinding(owner.entry,selectedActionGame?.gameMedia);
    return action!=='playback'||settled&&owner.entry.bindingRevision===next.bindingRevision&&sameWallpaperPlayback(next.playback,owner.entry.playback);
  }catch(error){showError(error,libraryNotice);return false;}
  finally{
    // The optimistic mode belongs only to this submitted choice. Both an
    // accepted save and a rejection settle back onto the current media model.
    if(modeChoice&&sharedWallpaperPreviewChoice===modeChoice){
      sharedWallpaperPreviewChoice=null;
      if(epoch===editPresentationEpoch&&selectedActionGame&&keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===owner.executable)presentSharedWallpaperEditor();
    }
    sharedWallpaperBusy=false;void flushSharedWallpaperPlayback();
  }
}
const sharedWallpaperDownloadRequests=new Map();
function setSharedWallpaperDownloadRequest(owner,request){
  sharedWallpaperDownloadRequests.delete(owner.key);
  sharedWallpaperDownloadRequests.set(owner.key,{mediaKey:owner.entry?.key,revision:Number(owner.entry?.bindingRevision||0),assetId:owner.entry?.assets?.dynamic?.id,...request,dataRoot:owner.dataRoot,executable:owner.executable});
  while(sharedWallpaperDownloadRequests.size>64)sharedWallpaperDownloadRequests.delete(sharedWallpaperDownloadRequests.keys().next().value);
  renderSharedWallpaperDownloadStatus();
}
function automaticWallpaperCachePause(reason){return reason==='media-cache-budget-full'||reason==='media-cache-budget-unknown';}
function wallpaperCapacityDetail(reason){
  switch(reason){
    case 'media-cache-budget-full':return '自动壁纸缓存已满';
    case 'media-cache-budget-unknown':return '暂时无法检查壁纸缓存用量';
    case 'media-disk-space-low':return '磁盘余量不足';
    case 'media-storage-unavailable':return '壁纸存储暂不可用';
  }
  return '';
}
function sharedWallpaperDownloadFailureDetail(reason){
  return reason==='media-steam-facts-unavailable'?'Steam 游戏资料暂不可用，请打开 Steam 并确认登录账号':wallpaperCapacityDetail(reason);
}
function sharedWallpaperDownloadFeedback(entry={},state={},request){
  if(entry.deleted||entry.deletedSlots?.dynamic)return null;
  if(request?.mediaKey&&request.mediaKey!==entry.key)request=null;
  const key=entry.key,rawActive=key?(state.active?.[key]||(state.current?.key===key?state.current:null)):null;
  const videoId=entry.assets?.dynamic?.id,selectionToken=entry.selectedVideo?.selectionToken;
  const replaced=request?.assetId&&videoId&&videoId!==request.assetId;
  const minimumRevision=Math.max(Number(request?.revision||0),replaced?Number(entry.bindingRevision||0):0);
  const pending=entry.refreshRequested&&entry.refreshSlot!=='static'||entry.selectedVideo&&entry.taskSlots?.includes('dynamic');
  // Local import clears the dynamic download intent, but queue summaries can
  // retain the old attempt even after the editor's request map is gone.
  const importedVideo=videoId&&entry.manualSlots?.dynamic&&!entry.selectedVideo&&!pending;
  const supersededByImport=record=>importedVideo&&Number(record.requestBindingRevision||0)<=Number(entry.bindingRevision||0);
  // Progress belongs to the submitted video request, just like terminal
  // queue receipts. Keep older hosts without a revision compatible.
  const active=rawActive&&!supersededByImport(rawActive)&&(!minimumRevision||rawActive.requestBindingRevision==null||Number(rawActive.requestBindingRevision)>=minimumRevision)?rawActive:null;
  // A newly accepted asset supersedes the old local failure and its older
  // queue receipt; unrelated playback edits of the same asset do not.
  if(request?.phase==='error'&&replaced)request=null;
  const rawItem=key?state.manualItems?.[key]:null;
  const receipt=rawItem&&!supersededByImport(rawItem)&&(!minimumRevision||Number(rawItem.requestBindingRevision||0)>=minimumRevision)?rawItem:null;
  if(request?.phase==='submitting')return {status:'pending',text:request.consoleTransfer?'正在下载动态壁纸…':'正在提交下载请求…',indeterminate:true};
  if(request?.phase==='error')return {status:'error',text:'下载请求未完成：'+request.error,canSearch:true};
  // A queue job can finish without publishing this video, and its receipt
  // outlives local imports and invalidated assets. Match completion to the media.
  const available=videoId&&entry.dynamicReady!==false&&!entry.manualSlots?.dynamic&&entry.invalidSlots?.dynamic!==videoId;
  const queued=request?.phase==='queued',ownSelection=queued&&request.selectionToken&&request.selectionToken===selectionToken;
  const revision=Number(receipt?.requestBindingRevision||0);
  const completed=receipt?.state==='done'&&selectionToken&&revision>0&&revision<=Number(entry.bindingRevision||0);
  if(!pending&&available&&(ownSelection||queued&&!request.selectionToken&&replaced||completed))return {status:'done',text:'动态壁纸已下载并应用',value:1};
  const item=receipt?.state==='done'?null:receipt;
  if(queued&&(!pending||request.selectionToken&&!ownSelection))request=null;
  if(!request&&!pending&&!active&&!item)return null;
  const error=item?.lastError||(pending?entry.error:''),stopped=item?.autoStopped||item?.state==='unavailable';
  // The batch cancellation or a policy pause cannot replace a terminal per-game receipt.
  if(!active&&(stopped||error==='media-video-selection-expired')){
    const reason=item?.stopReason||error;
    const detail=error==='media-video-selection-expired'?'官方视频候选已更新，请重新选择':reason==='automatic-time-budget-exhausted'||error==='media-task-time-budget'?'本轮下载时间预算已用完，可重新选择视频重试':reason==='automatic-attempt-budget-exhausted'?'本轮下载重试次数已用完，可重新选择视频重试':sharedWallpaperDownloadFailureDetail(error||reason)||(/network|http-429|http-5|truncated|empty/.test(error)?'网络连接持续失败':String(error||reason||'所选视频暂不可用'));
    return {status:'error',text:'下载未完成：'+detail+'；当前壁纸保留',canSearch:true};
  }
  if(state.manualState==='cancelled'&&item&&!active)return {status:'waiting',text:'本轮下载已停止，所选视频已保留',canSearch:true};
  const pauses={'on-battery':'电池模式，等待接通电源后继续','wallpaper-on-battery':'已启用离电关闭，等待接通电源后继续','wallpaper-power-unknown':'正在确认供电状态','power-unknown':'正在确认供电状态','startup-protection':'启动保护结束后继续','low-battery':'低电量，等待充电后继续','battery-saver':'节电模式下暂停','cpu-busy':'后台负载较高，等待空闲后继续','cpu-unknown':'正在检测后台负载','cpu-recovering':'等待后台负载稳定后继续','game-running':'游戏运行中，等待后台下载恢复'};
  const now=Date.now(),manual=Boolean(key)&&Number(state.manualUntil||0)>now&&Number(state.manualUntil)<=now+900000&&(!Array.isArray(state.manualTargets)||state.manualTargets.includes(key));
  // A retained media error is not a retry receipt after the queue has drained.
  const queueSettled=!mediaDownloadReadUnavailable(state)&&!active&&!manual&&!state.workerPid&&!state.activeCount&&!state.catalogPending&&state.remaining===0&&state.nextDueAt===-1;
  const softPauses=['game-running','cpu-busy','cpu-unknown','cpu-recovering'];
  // An exact hand-picked receipt can explain this retry more precisely than
  // the batch's automatic cache pause. Never suppress a power or disk pause.
  const hasOwnSteamFactsFailure=ownSelection&&pending&&minimumRevision>0&&revision===minimumRevision&&
    item?.lastError==='media-steam-facts-unavailable';
  const policyPause=manual&&ownSelection&&state.manualSelectedCacheOverride===true&&automaticWallpaperCachePause(state.pauseReason)?'':state.pauseReason;
  const pause=[state.resourcePauseReason,policyPause].find(reason=>reason&&!(manual&&softPauses.includes(reason))&&
    !(hasOwnSteamFactsFailure&&reason==='media-cache-budget-full'));
  const pauseDetail=wallpaperCapacityDetail(pause)||pauses[pause];
  if((!error||!queueSettled)&&pauseDetail)return {status:'waiting',text:pauseDetail+'；当前壁纸保留'};
  if(active){
    if(active.phase==='retrying')return {status:'retrying',text:'网络波动，正在按弱网策略重试…',indeterminate:true};
    if(active.phase==='publishing')return {status:'pending',text:'下载完成，正在应用动态壁纸…',indeterminate:true};
    const total=Number(active.totalBytes||0),bytes=Math.max(0,Number(active.bytes||0));
    if(total>0)return {status:'downloading',text:'正在下载动态壁纸 · '+Math.min(100,Math.floor(bytes*100/total))+'%',value:Math.min(1,bytes/total)};
    const mb=bytes>0?' · 已下载 '+(bytes/1048576).toFixed(1)+' MB':'';
    return {status:'downloading',text:(active.phase==='downloading'?'正在下载动态壁纸':'正在连接视频来源')+mb,indeterminate:true};
  }
  if(error){
    if(error==='media-video-selection-expired')return {status:'error',text:'官方视频候选已更新，请重新选择；当前壁纸保留',canSearch:true};
    const network=/network|http-429|http-5|truncated|empty/.test(error),retryAt=Number(item?.retryAt??entry.retryAt??0);
    const failureDetail=sharedWallpaperDownloadFailureDetail(error);
    if(!queueSettled&&(retryAt>now||manual))return {status:'retrying',text:(failureDetail||(network?'网络暂不稳定':'下载暂未完成'))+'，已保留所选视频，等待重试；当前壁纸保留',canSearch:true};
    if(!queueSettled&&item?.state==='pending')return {status:'pending',text:'已加入下载队列，等待处理；当前壁纸保留',indeterminate:true};
    const detail=failureDetail||(network?'网络下载未完成':/task-timeout|task-time-budget/.test(error)?'下载超时，可重新选择视频重试':pauses[error]||String(error));
    return {status:'error',text:'下载未完成：'+detail+'；当前壁纸保留',canSearch:true};
  }
  if(request?.phase==='queued'||item)return {status:'pending',text:'已加入下载队列，等待处理；当前壁纸保留',indeterminate:true};
  if(pending)return {status:'waiting',text:'壁纸更新尚未完成，等待下载安排；可重新选择视频重试',canSearch:true};
  return null;
}
function renderSharedWallpaperDownloadStatus(){
  try{paintSharedWallpaperDownloadStatus();}
  catch(error){editorArtworkRenderPending=true;mediaDownloadPaintPending=true;reportUiError('shared-wallpaper-progress-presentation',error);}
}
function restoreWallpaperRetryFocus(retry){
  if(!libraryRenderAllowed()||activeWorkspaceModal()!==$('#edit-modal'))return;
  const preview=$('#artwork-wallpaper-preview');
  if(isVisuallyPresent(retry))focusWorkspaceElement(retry);
  else if(editorArtworkActionAvailable('wallpaper')&&isVisuallyPresent(preview))focusWorkspaceElement(preview);
  else focusModalItem($('#edit-modal'),$('#edit-back-button'));
}
function paintSharedWallpaperDownloadStatus(){
  const panel=document.getElementById('shared-wallpaper-download-status');if(!panel||!libraryRenderAllowed())return;
  const retry=panel.querySelector('button'),retryFocused=document.activeElement===retry;
  const game=selectedActionGame;
  if(!game){panel.classList.add('hidden');return;}
  const bound=game.gameMedia||{},fresh=snapshot.gameMedia?.entries?.[bound.key];
  const entry=fresh&&Number(fresh.bindingRevision||0)>=Number(bound.bindingRevision||0)?fresh:bound;
  const request=sharedWallpaperDownloadRequests.get(keyFor(game));
  const currentRequest=request?.dataRoot===normalizedUiPath(snapshot.dataRoot)&&request?.executable===normalizedUiPath(game.primaryExecutable||'')?request:null;
  const dynamic=sharedWallpaperMode()==='dynamic';
  // A draft AppID can retain a static preview while its chosen video downloads.
  const manualVideo=entry.key&&currentRequest?.mediaKey===entry.key&&
    (currentRequest.phase!=='queued'||currentRequest.selectionToken&&currentRequest.selectionToken===entry.selectedVideo?.selectionToken);
  const feedback=(dynamic||manualVideo)?sharedWallpaperDownloadFeedback(entry,snapshot.mediaDownloads||{},currentRequest):
    entry.modeExplicit&&entry.wallpaperMode==='static'&&sharedWallpaperPreviewUrl(entry,'dynamic')?
      {status:'done',canSearch:false,value:1}:null;
  panel.classList.toggle('hidden',!feedback);
  if(!feedback){if(retryFocused)restoreWallpaperRetryFocus(retry);return;}
  if(panel.dataset.status!==feedback.status)panel.dataset.status=feedback.status;
  const text=panel.querySelector('[data-wallpaper-download-label]'),label=!dynamic&&feedback.status==='done'?'动态壁纸已下载，当前仅预览静态图；播放由全局开关控制':feedback.text;
  if(text.textContent!==libraryText(label))text.textContent=libraryText(label);
  const bar=panel.querySelector('progress');
  if(feedback.indeterminate){if(bar.hasAttribute('value'))bar.removeAttribute('value');}
  else if(!bar.hasAttribute('value')||bar.value!==Number(feedback.value||0))bar.value=Number(feedback.value||0);
  retry.classList.toggle('hidden',!feedback.canSearch);
  if(!feedback.canSearch&&retryFocused)restoreWallpaperRetryFocus(retry);
}
async function searchSharedWallpaperVideos(owner,retryOrigin=null,manualQuery=null){
  if(sharedWallpaperBusy)return false;
  const searchAppId=sharedWallpaperSearchAppId();
  const consoleSearch=!searchAppId&&!isNativeSteamGame(selectedActionGame)&&!selectedActionGame?.mediaOnly&&!!owner.executable;
  if(!consoleSearch&&!validSteamAppIdInput(searchAppId)){
    showNotice('请在当前编辑页填写有效的 Steam AppID 后搜索动态壁纸，无需先保存。',true,libraryNotice);
    focusWorkspaceElement($('#identity-steam-id'));return false;
  }
  const anchor=owner.entry,detached=!consoleSearch&&(!anchor?.key||Number(anchor.appId||0)!==Number(searchAppId));
  const searchTitle=consoleSearch?(manualQuery??(editDraft?.game===selectedActionGame?draftName()||gameDisplayName(selectedActionGame):gameDisplayName(selectedActionGame))).trim():'';
  const localExecutable=consoleSearch?selectedActionGame.primaryExecutable:'';
  // A draft ID authorizes an AppID-only media choice. Never pass the local
  // EXE here: searching/selecting media must not save or verify its identity.
  if(detached)owner={...owner,target:{appId:Number(searchAppId),name:gameDisplayName(selectedActionGame),verified:true},entry:null};
  const qualitySelect=document.getElementById('artwork-video-quality');qualitySelect.value=String([480,720,1080].includes(owner.entry?.selectedVideo?.preferredHeight)?owner.entry.selectedVideo.preferredHeight:720);document.getElementById('artwork-video-quality-row').classList.toggle('hidden',consoleSearch);workspaceDropdownForSelect(qualitySelect);refreshWorkspaceDropdown(qualitySelect);qualitySelect.onchange=()=>{if(!consoleSearch)for(const item of document.querySelectorAll('[data-video-candidate] .artwork-candidate-meta'))item.textContent=libraryText(qualitySelect.value+'p 优先');};
  const token=++artworkTaskToken,epoch=silentRefreshEpoch;downloadingCandidateUrl='';artworkTaskInFlight=true;artworkSearchSlot='wallpaper';artworkSearchType='dynamic';stopSharedWallpaperPreview();document.querySelector('#artwork-search-modal .eyebrow').textContent=libraryText('视频候选');
  const modal=document.getElementById('artwork-search-modal'),list=document.getElementById('artwork-search-list');
  const titleForm=$('#artwork-video-title-form'),titleInput=$('#artwork-video-title-query');
  titleForm.classList.toggle('hidden',!consoleSearch);
  if(consoleSearch){titleInput.value=searchTitle;finishControllerTextInput(titleInput);}
  document.getElementById('artwork-search-title').textContent=libraryText('选择动态壁纸');document.getElementById('artwork-search-summary').textContent=libraryText(consoleSearch?'正在查询非 Steam 素材…':'正在读取 Steam 官方预告片…');
  list.replaceChildren();list.dataset.artworkType='wallpaper';document.getElementById('artwork-search-empty').classList.add('hidden');modal.classList.remove('hidden');
  // Presentation stays owned by this gallery after a media revision advances;
  // native search/selection authorization still requires the captured revision.
  const ownerPresent=()=>owner.dataRoot===normalizedUiPath(snapshot.dataRoot)&&selectedActionGame&&keyFor(selectedActionGame)===owner.key&&normalizedUiPath(selectedActionGame.primaryExecutable||'')===owner.executable&&(detached||!owner.entry?.key||selectedActionGame.gameMedia?.key===owner.entry.key);
  const ownerCurrent=()=>{
    if(!ownerPresent()||sharedWallpaperSearchAppId()!==searchAppId)return false;
    if(!owner.entry?.key)return true;
    const entry=detached?snapshot.gameMedia?.entries?.[owner.entry.key]:selectedActionGame.gameMedia;
    return entry?.key===owner.entry.key&&!entry.deleted&&Number(entry.appId||0)===Number(searchAppId)&&Number(entry.bindingRevision||0)===Number(owner.entry.bindingRevision||0);
  };
  const presenting=()=>modal.isConnected&&!silentRefreshClosed&&epoch===silentRefreshEpoch&&token===artworkTaskToken&&!modal.classList.contains('hidden')&&ownerPresent();
  const current=()=>presenting()&&ownerCurrent();
  const lease=beginArtworkSearchPresentation(presenting);
  if(retryOrigin||consoleSearch){
    const editEpoch=editPresentationEpoch;
    lease.restoreFocus=()=>{if(editPresentationEpoch===editEpoch&&ownerPresent())restoreWallpaperRetryFocus(retryOrigin);};
    requestArtworkSearchFocus(consoleSearch?titleInput:$('#artwork-search-close'),lease);
  }
  const restartSearch=query=>{if(presenting()&&!sharedWallpaperBusy&&!artworkTaskInFlight)void searchSharedWallpaperVideos(captureSharedWallpaperWrite(),retryOrigin,query);};
  titleForm.onsubmit=consoleSearch?event=>{
    event.preventDefault();
    const query=titleInput.value.trim();
    if(query)restartSearch(query);
  }:null;
  const searchRetry=()=>{const retry=document.createElement('button');retry.type='button';retry.className='button';retry.dataset.videoSearchRetry='true';retry.textContent=libraryText('重新搜索');retry.addEventListener('click',()=>restartSearch(manualQuery));return retry;};
  const staleSearch=()=>queueArtworkSearchPresentation(lease,()=>{if(!presenting())return;document.getElementById('artwork-search-summary').textContent=libraryText('壁纸设置已更新，请重新搜索后选择；当前壁纸保留。');document.getElementById('artwork-search-empty').classList.add('hidden');const retry=searchRetry();list.replaceChildren(retry);requestArtworkSearchFocus(retry,lease);});
  const searchError=error=>{if(!current()){staleSearch();return;}queueArtworkSearchPresentation(lease,()=>{if(!current()){staleSearch();return;}document.getElementById('artwork-search-summary').textContent=libraryText('动态壁纸搜索未完成：'+String(error?.message||error));document.getElementById('artwork-search-empty').classList.add('hidden');const retry=searchRetry();retry.textContent=libraryText('重试搜索');list.replaceChildren(retry);requestArtworkSearchFocus(retry,lease);});};
  const selectionError=error=>queueArtworkSearchPresentation(lease,()=>{
    if(!current()){staleSearch();return;}
    document.getElementById('artwork-search-summary').textContent=libraryText('动态壁纸选择或下载请求未完成：'+String(error?.message||error)+'；可重试候选或重新搜索，完成前保留当前壁纸。');
    if(!list.querySelector('[data-video-search-retry]'))list.appendChild(searchRetry());
  });
  lease.onError=searchError;
  try{
    if(detached){
      const entry=await owner.submit('mediaCreate',owner.target);if(!current()){staleSearch();return false;}
      if(entry?.key!=='steam-'+searchAppId||Number(entry.appId||0)!==Number(searchAppId)||!entry.identityVerified||!Number.isSafeInteger(Number(entry.bindingRevision))||entry.deleted)throw new Error('动态壁纸没有返回当前 Steam AppID 的有效媒体记录，请重试');
      const known=snapshot.gameMedia?.entries?.[entry.key];
      if(known&&(known.deleted||Number(known.appId||0)!==Number(entry.appId)||Number(known.bindingRevision||0)>Number(entry.bindingRevision))){staleSearch();return false;}
      snapshot.gameMedia={...snapshot.gameMedia,entries:{...snapshot.gameMedia?.entries,[entry.key]:entry}};
      owner.entry=entry;
    }
    const result=consoleSearch?await owner.submit('mediaSearchConsoleVideos',{executable:localExecutable,query:searchTitle,useLocalTitleFallback:manualQuery===null}):await owner.submit('mediaSearchVideos',owner.entry||owner.target);
    return queueCheckedArtworkSearch(lease,result,null,()=>{
    if(!current()){staleSearch();return false;}
    if(Number(result?.appId||0)!==Number(searchAppId))throw new Error('动态壁纸搜索返回了其他 Steam AppID，请重新搜索');
    if(consoleSearch&&result?.candidates?.length){
      const entry=result.entry,known=snapshot.gameMedia?.entries?.[entry?.key];
      if(!entry?.key?.startsWith('exe-')||entry.key!==result.entryKey||Number(entry.appId||0)!==0||entry.deleted||
          normalizedUiPath(entry.executable||'')!==owner.executable||Number(entry.bindingRevision)!==Number(result.bindingRevision)||
          anchor?.key&&anchor.key!==entry.key||known&&(known.deleted||Number(known.bindingRevision)>Number(result.bindingRevision)))throw new Error('本地游戏的壁纸绑定已变化，请重新搜索');
      snapshot.gameMedia={...snapshot.gameMedia,entries:{...snapshot.gameMedia?.entries,[entry.key]:entry}};
      owner.target={...entry};applySharedWallpaperWrite(owner,entry);
    }
    const entryKey=owner.entry?.key||selectedActionGame.gameMedia?.key;
    if(result?.entryKey&&entryKey&&result.entryKey!==entryKey)throw new Error('动态壁纸游戏绑定已变化，请重新搜索');
    const selectionCanSettle=revision=>{
      const known=snapshot.gameMedia?.entries?.[entryKey];
      return owner.dataRoot===normalizedUiPath(snapshot.dataRoot)&&known?.key===entryKey&&!known.deleted&&Number(known.appId||0)===Number((owner.entry||owner.target)?.appId||0)&&Number(known.bindingRevision||0)<=Number(revision||0);
    };
    const candidates=Array.isArray(result?.candidates)?result.candidates:[];
    document.getElementById('artwork-search-summary').textContent=libraryText((result.query||'当前游戏')+' · '+candidates.length+' 个动态壁纸候选 · '+(consoleSearch?'选择后开始下载':'选择后后台下载'));
    document.getElementById('artwork-search-empty').textContent=libraryText(candidates.length?'':consoleSearch?'非 Steam 素材目录暂无匹配，可指定本地视频。':'该游戏暂无可用的官方预告片，可返回后指定本地视频。');document.getElementById('artwork-search-empty').classList.toggle('hidden',candidates.length!==0);
    for(const candidate of candidates){const card=document.createElement('button');card.type='button';card.className='artwork-candidate';card.dataset.videoCandidate=candidate.id;
      const preview=document.createElement('span');preview.className='artwork-candidate-preview';
      const sourceLabel=consoleSearch?({'playstation-store':'PlayStation 官方预告片',nintendo:'任天堂官方视频',atlus:'Atlus 官网循环视频',nookipedia:'Nookipedia 岛屿宣传片',motionbgs:'MotionBGS'}[candidate.provider]||'视频候选'):'Steam 官方预告片';
      if(candidate.previewUrl){const img=document.createElement('img');img.src=candidate.previewUrl;img.alt=candidate.title||'动态壁纸';img.loading='lazy';img.addEventListener('error',()=>{preview.textContent=libraryText(sourceLabel);},{once:true});preview.appendChild(img);}else preview.textContent=libraryText(sourceLabel);
      const qualityLabel=()=>consoleSearch?sourceLabel+' · '+candidate.quality:qualitySelect.value+'p 优先';
      const title=document.createElement('strong');title.className='artwork-candidate-title';title.textContent=candidate.title||sourceLabel;const meta=document.createElement('span');meta.className='artwork-candidate-meta';meta.textContent=qualityLabel();card.append(preview,title,meta);
      card.addEventListener('click',async()=>{if(artworkSearchFrozen||!libraryRenderAllowed())return;if(!current()){staleSearch();return;}if(sharedWallpaperBusy)return;sharedWallpaperBusy=true;card.disabled=true;setSharedWallpaperDownloadRequest(owner,{phase:'submitting',token,consoleTransfer:consoleSearch,assetId:owner.entry?.assets?.dynamic?.id});meta.textContent=libraryText('正在加入下载队列…');
        const viewEpoch=artworkSearchViewEpoch;
        const viewCurrent=()=>viewEpoch===artworkSearchViewEpoch&&!artworkSearchFrozen&&libraryRenderAllowed()&&ownerCurrent()&&token===artworkTaskToken;
        const canPresentReceipt=async()=>{
          if(!presenting()||!viewCurrent())return false;
          try{await checkArtworkSearchPower(result);}catch{return false;}
          return presenting()&&viewCurrent();
        };
        try{const target=owner.entry||owner.target;
          if(consoleSearch){
            const progress=document.createElement('progress');progress.setAttribute('aria-label',libraryText('动态壁纸下载'));meta.textContent=libraryText('正在下载 MP4…');card.appendChild(progress);
            try{
              const received=await invokeArtworkSearchBound(result.artworkSearchPower,'mediaDownloadConsoleVideo',{executable:localExecutable,bindingRevision:result.bindingRevision,searchToken:result.searchToken,candidateId:candidate.id},0);
              const asset=received?.assets?.dynamic;
              if(received?.deleted||received?.dynamicReady!==true||asset?.kind!=='video'||!asset.id||
                  !Number.isSafeInteger(received.bindingRevision)||received.bindingRevision<=Number(result.bindingRevision)||
                  normalizedUiPath(received.executable||'')!==owner.executable){
                throw new Error('下载未返回当前游戏的新动态壁纸，请刷新后确认。');
              }
              const settled=settleSharedWallpaperWrite(owner,received,target);
              if(settled)renderCardOperationLibrary('console-video-download-presentation');
              const activeAsset=owner.entry?.assets?.dynamic;
              const matched=settled&&owner.entry.dynamicReady===true&&activeAsset?.id===asset.id;
              if(matched&&await canPresentReceipt()&&viewCurrent()&&owner.entry?.assets?.dynamic?.id===asset.id){
                modal.classList.add('hidden');lease.restoreFocus?.();showNotice('动态壁纸已下载。',false,libraryNotice);
              }else if(!matched&&presenting()&&viewCurrent()){staleSearch();}
            }finally{progress.remove();}
            return;
          }
          const received=await invokeArtworkSearchBound(result.artworkSearchPower,'mediaSelectVideo',{...target,bindingRevision:result.bindingRevision,searchToken:result.searchToken,candidateId:candidate.id,preferredHeight:Number(qualitySelect.value)||720},0);const next=retainSharedWallpaperPreviews(owner,received);
          if(!next?.key||entryKey&&next.key!==entryKey||Number(next.appId||0)!==Number(target.appId||0)||!Number.isFinite(Number(next.bindingRevision))||Number(next.bindingRevision)<Number(result.bindingRevision||0))throw new Error('选择或下载请求未返回有效的游戏回执，请重试');
          // Back retires this gallery, not a submitted native write. Settle only
          // the captured media record; later bindings and removals take precedence.
          const attach=ownerCurrent()||(detached&&ownerPresent()&&sharedWallpaperSearchAppId()===searchAppId);
          if(!selectionCanSettle(next.bindingRevision))return;
          snapshot.gameMedia={...snapshot.gameMedia,entries:{...snapshot.gameMedia?.entries,[next.key]:next}};
          setSharedWallpaperDownloadRequest(owner,{phase:'queued',token,mediaKey:next.key,selectionToken:next.selectedVideo?.selectionToken,revision:Number(next.bindingRevision||0),assetId:owner.entry?.assets?.dynamic?.id});
          if(attach&&detached){selectedActionGame.gameMedia=next;if(editDraft?.game===selectedActionGame)editDraft.wallpaperPreviewAppId=searchAppId;owner.entry=next;presentSharedWallpaperEditor();}
          else if(attach)applySharedWallpaperWrite(owner,next);else owner.entry=next;
          if(!await canPresentReceipt()||!viewCurrent()||!selectionCanSettle(next.bindingRevision)){renderCardOperationLibrary('video-selection-background-render');return;}
          closeWorkspaceDropdown(false);modal.classList.add('hidden');renderCardOperationLibrary('video-selection-presentation');lease.restoreFocus?.();showNotice('已选择“'+candidate.title+'”，已加入下载队列；完成前保留当前壁纸。',false,libraryNotice);
          try{
            const downloadsBefore=snapshot.mediaDownloads;
            const state=await readArtworkVideoSelectionState(result,next.key,viewCurrent);if(!state||!viewCurrent())return;
            const entry=state.gameMedia?.entries?.[next.key];
            // This read can trail a newer full snapshot or a removal. A missing
            // or foreign entry cannot restore the earlier selection receipt.
            const refreshed=entry?.key===next.key&&Number(entry.appId||0)===Number(next.appId||0)&&Number.isFinite(Number(entry.bindingRevision))&&Number(entry.bindingRevision)>=Number(next.bindingRevision||0)&&selectionCanSettle(entry.bindingRevision)?retainSharedWallpaperPreviews(owner,entry):null;
            if(refreshed)snapshot.gameMedia={...snapshot.gameMedia,entries:{...snapshot.gameMedia?.entries,[next.key]:refreshed}};
            if(state.mediaDownloads&&snapshot.mediaDownloads===downloadsBefore)renderMediaDownloads(state.mediaDownloads);
            if(refreshed)applySharedWallpaperWrite(owner,refreshed);renderCardOperationLibrary('video-selection-state-presentation');
          }
          catch(error){if(viewCurrent()&&error?.message!=='media-power-superseded')showNotice('动态壁纸选择请求已完成，下载状态刷新未完成：'+String(error?.message||error)+'；完成前保留当前壁纸。',true,libraryNotice);}
        }catch(error){if(sharedWallpaperDownloadRequests.get(owner.key)?.token===token&&selectionCanSettle(result.bindingRevision))setSharedWallpaperDownloadRequest(owner,{phase:'error',token,error:String(error?.message||error)});if(viewEpoch===artworkSearchViewEpoch&&!artworkSearchFrozen)selectionError(error);}finally{sharedWallpaperBusy=false;card.disabled=false;meta.textContent=libraryText(qualityLabel());if(sharedWallpaperDownloadRequests.get(owner.key)?.phase==='submitting'&&sharedWallpaperDownloadRequests.get(owner.key)?.token===token)sharedWallpaperDownloadRequests.delete(owner.key);if(presenting()&&viewCurrent())card.focus();renderSharedWallpaperDownloadStatus();void flushSharedWallpaperPlayback();}
      });list.appendChild(card);
    }
    const focusTarget=list.querySelector('button');
    if(!consoleSearch||document.activeElement!==titleInput||titleInput.readOnly)requestArtworkSearchFocus(focusTarget,lease);
    },staleSearch);
  }catch(error){searchError(error);return false;}
  finally{if(token===artworkTaskToken)artworkTaskInFlight=false;}
}
async function actOnSharedWallpaper(action,retryOrigin=null){
  const owner=captureSharedWallpaperWrite();if(!owner)return false;const slot=sharedWallpaperMode();
  if(action==='search'){if(slot==='dynamic')return searchSharedWallpaperVideos(owner,retryOrigin);return searchArtwork('wallpaper');}
  if(action==='delete')return updateSharedWallpaper('delete',{slot},owner);
  if(action!=='replace'||sharedWallpaperBusy)return false;sharedWallpaperBusy=true;
  try{
    const picked=await invoke(slot==='dynamic'?'pickVideo':'pickArtwork');if(picked?.cancelled||!picked?.path)return true;
    const submit=bindWorkspacePickerInvoke(picked);
    const entry=owner.entry||await submit('mediaCreate',owner.target);
    const imported=await submit('mediaImport',{...entry,source:picked.path,slot});
    // Settle against the current record before advancing queued edits. A
    // full-library read or replay is not part of this accepted publication.
    if(settleSharedWallpaperWrite(owner,imported,entry))renderCardOperationLibrary('shared-wallpaper-import-presentation');return true;
  }catch(error){showError(error,libraryNotice);return false;}
  finally{sharedWallpaperBusy=false;void flushSharedWallpaperPlayback();}
}
function showSharedWallpaperPlaybackFeedback(message){
  const feedback=$('#shared-wallpaper-playback-feedback');
  feedback.textContent=libraryText(message);feedback.classList.toggle('hidden',!message);
}
function closeSharedWallpaperPlayback(restoreFocus=true){
  const modal=$('#shared-wallpaper-playback-modal');
  if(!modal||modal.classList.contains('hidden'))return false;
  libraryPlaybackFeedback=null;
  closeWorkspaceDropdown(false);
  modal.classList.add('hidden');
  $('#edit-modal').inert=false;
  const button=$('#shared-wallpaper-playback-open');
  button.setAttribute('aria-expanded','false');
  if(restoreFocus)focusWorkspaceElement(button);
  return true;
}
(function installSharedWallpaperPreview(){
  const preview=document.getElementById('artwork-wallpaper-preview'),pane=preview?.closest('.artwork-pane');if(!preview||!pane)return;
  const status=document.createElement('div');status.id='shared-wallpaper-download-status';status.className='shared-wallpaper-download-status hidden';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.innerHTML=libraryControls('<span data-wallpaper-download-label></span><progress max="1" value="0" aria-label="当前动态壁纸下载进度"></progress><button type="button" class="button hidden" data-edit-row="wallpaper-download-retry">重新选择视频</button>');
  status.querySelector('button').addEventListener('click',event=>{if(sharedWallpaperBusy)return;const owner=captureSharedWallpaperWrite();if(owner)void searchSharedWallpaperVideos(owner,event.currentTarget);});preview.after(status);
  const aside=document.createElement('aside');aside.className='shared-wallpaper-settings';aside.setAttribute('aria-label',libraryText('壁纸设置'));
  const choice=document.createElement('div');choice.className='shared-wallpaper-modes';choice.setAttribute('aria-label',libraryText('壁纸类型'));
  for(const mode of ['static','dynamic']){const button=document.createElement('button');button.type='button';button.className='button';button.dataset.sharedWallpaperMode=mode;button.textContent=libraryText(mode==='static'?'静态壁纸':'动态壁纸');button.addEventListener('click',event=>selectSharedWallpaperMode(button,workspaceTouchFeedback(event,button)));choice.appendChild(button);}
  const playbackButton=document.createElement('button');playbackButton.type='button';playbackButton.className='button';playbackButton.id='shared-wallpaper-playback-open';playbackButton.textContent=libraryText('播放设置');playbackButton.setAttribute('aria-haspopup','dialog');playbackButton.setAttribute('aria-controls','shared-wallpaper-playback-modal');playbackButton.setAttribute('aria-expanded','false');choice.appendChild(playbackButton);
  aside.appendChild(choice);pane.appendChild(aside);
  const modal=$('#shared-wallpaper-playback-modal'),tools=$('#shared-wallpaper-playback');
  document.addEventListener('focusin',()=>{
    if(libraryPlaybackFeedback&&!libraryPlaybackInputCurrent(libraryPlaybackFeedback))libraryPlaybackFeedback=null;
  });
  const startMode=tools.querySelector('#shared-wallpaper-start-mode'),skips=tools.querySelector('#shared-wallpaper-skip'),lengths=tools.querySelector('#shared-wallpaper-length');
  for(const value of [0,3,5,8,10,15,20,30]){const option=document.createElement('option');option.value=String(value);option.textContent=libraryText(value===0?'不跳过':value===8?'8 秒（推荐）':value+' 秒');skips.appendChild(option);}
  for(const value of [30,60,90,120,0]){const option=document.createElement('option');option.value=String(value);option.textContent=libraryText(value?value+' 秒':'完整播放');lengths.appendChild(option);}
  skips.value='8';lengths.value='30';
  for(const select of [startMode,skips,lengths]){select.addEventListener('change',queueSharedWallpaperPlayback);const dropdown=upgradeWorkspaceSelect(select);if(select===lengths)dropdown.trigger.setAttribute('aria-describedby','shared-wallpaper-duration-hint');}
  playbackButton.addEventListener('click',()=>{
    if(!selectedActionGame||activeWorkspaceModal()?.id!=='edit-modal')return;
    libraryPlaybackFeedback=null;
    showSharedWallpaperPlaybackFeedback('');
    closeWorkspaceDropdown(false);
    modal.classList.remove('hidden');
    playbackButton.setAttribute('aria-expanded','true');
    focusWorkspaceElement(workspaceDropdownTriggerForSelect(startMode),false);
    $('#edit-modal').inert=true;
  });
  for(const id of ['shared-wallpaper-playback-close','shared-wallpaper-playback-back'])$('#'+id).addEventListener('click',()=>closeSharedWallpaperPlayback());
  modal.addEventListener('click',event=>{if(event.target===modal)closeSharedWallpaperPlayback();});
})();

// Left library presentation reuses the existing snapshot, native IPC and write owners.
function librarySidebarState(){return document.getElementById('library-view')?._sidebarState||null;}
function librarySidebarMatches(game){
  const query=librarySidebarState()?.query||'';
  if(!query || String(gameDisplayName(game)||'').toLocaleLowerCase().includes(query))return true;
  if(!isNativeSteamGame(game))return false;
  const manifest=nativeCardManifestName(game);
  return Boolean(manifest) && [manifest,game.primaryProductName,game.primaryFileDescription,game.directoryName]
    .some(name=>typeof name==='string' && name.toLocaleLowerCase().includes(query));
}
function librarySidebarIcon(name){const icons=LIBRARY_SIDEBAR_ICONS;return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]||icons.grid}</svg>`;}
function librarySidebarCurrentGame(){
 if(activeLibraryCard()?.dataset.nativeScanUnconfirmed==='true')return null;
 const visible=mergedGames().filter(game=>category(game)===activeTab&&librarySidebarMatches(game));
 // Footer actions must follow a card on the current page. Remembered focus
 // from another category or a filtered result cannot target a hidden game.
 for(const key of [activeLibraryCard()?.dataset.directory,librarySidebarState()?.lastCard,currentCardDirectory]){
  if(!key)continue;const game=visible.find(game=>keyFor(game)===normalizedUiPath(key));if(game)return game;
 }
 return visible[0];
}
function librarySidebarPage(page='library',restore=true){
 const state=librarySidebarState();if(!state)return;
 const previous=state.page;state.page=page;
 if(previous!==page){retireLibraryPathPicker();libraryScanRootRemovalFeedback=null;libraryGameRemovalFeedback=null;manualScanFeedback=null;manualRefreshFeedback=null;retireSteamRuntimeFeedback();}
 const management=$('#library-management-page'),main=$('#library-main-page');
 main.classList.toggle('hidden',page!=='library');management.classList.toggle('hidden',page==='library');
 for(const [id,kind] of [['directory-settings-panel','sources'],['manual-game-panel','manual']])$('#'+id).classList.toggle('hidden',page!==kind);
 $('#directory-settings-toggle').setAttribute('aria-expanded',String(page==='sources'));$('#manual-game-settings-toggle').setAttribute('aria-expanded',String(page==='manual'));
 $('#library-management-title').textContent=libraryText(page==='sources'?'游戏库来源':'单独添加游戏');
 $('#library-management-description').textContent=libraryText(page==='sources'?'管理需要扫描的游戏目录。移除来源不会删除游戏文件。':'选择一个游戏的主程序，沿用原有识别与加入流程。');
 $('#library-view').dataset.libraryPage=page;
 syncLibrarySidebarDock();
 if(restore){const target=page==='library'?$('#'+(previous==='sources'?'directory-settings-toggle':'manual-game-settings-toggle')):page==='sources'?$('#pick-root-button'):$('#pick-game-button');focusWorkspaceElement(target);}
}
function librarySidebarPageClick(page,event,target,restore=true){
 const previous=librarySidebarState()?.page;
 if(activeWorkspaceModal()||workspaceDropdownCurrent(openWorkspaceDropdownState)||!workspaceInputTarget(target))return;
 const touch=previous!==page&&libraryRenderAllowed()&&workspaceTouchFeedback(event,target);
 librarySidebarPage(page,restore);
 if(touch&&librarySidebarState()?.page===page)libraryInteractionMessage('libraryManagementFeedback');
}
function syncLibrarySidebarDock(){
 const state=librarySidebarState();if(!state)return;
 const management=state.page!=='library';$('#library-dock-select').classList.toggle('hidden',management);$('#library-dock-edit').classList.toggle('hidden',management);
 $('#library-dock-back').querySelector('[data-library-back-label]').textContent=libraryText(management?'返回游戏库':'返回');
 const game=librarySidebarCurrentGame();const unconfirmed=activeLibraryCard()?.dataset.nativeScanUnconfirmed==='true';$('#library-dock-name').textContent=game&&!management&&!unconfirmed?gameDisplayName(game):libraryText(management?(state.page==='sources'?'游戏库来源':'单独添加游戏'):unconfirmed?'Steam 安装状态待确认':'当前分类没有游戏');
 $('#library-dock-select').disabled=!game||!pageSelectable(game);$('#library-dock-edit').disabled=!game;
}
function fitLibrarySidebarCards(){
 const state=librarySidebarState(),scroll=$('#library-sidebar-scroll');if(!state||!scroll||state.page!=='library'||!libraryRenderAllowed())return;
 const width=library.clientWidth,height=scroll.clientHeight-20,gap=state.density==='compact'?12:innerWidth<=1400?13:16;
 let columns=innerWidth<760?Math.max(2,Math.floor((width+gap)/125)):innerWidth<=1400?Math.max(3,Math.min(7,Math.floor((width+gap)/125))):8;
 if(innerWidth>=760)while(columns<11&&2*((width-gap*(columns-1))/columns*1.5+44)+18>height&&(width-gap*columns)/(columns+1)>92)columns++;
 if(state.density==='compact')columns=innerWidth<760?columns+1:Math.ceil(columns*1.4);
 library.style.setProperty('--library-columns',String(columns));library.classList.toggle('small-library-cards',(width-gap*(columns-1))/columns<110);
 const card=libraryCards()[0],rows=card?Math.max(1,Math.floor((height+18)/(card.getBoundingClientRect().height+18))):0;
 $('#library-density-count').textContent=libraryText(card?`${columns} 列 · 一屏 ${columns*rows} 张`:'');
}
function syncLibrarySidebar(){
 const state=librarySidebarState();if(!state)return;
 const title=CATEGORY_DEFINITIONS[activeTab]?.label||'游戏库';$('#library-main-title').textContent=libraryText(title);
 for(const tab of document.querySelectorAll('.page-tab')){
  if(!tab.querySelector('.sidebar-tab-icon')){const icon=document.createElement('i');icon.className='sidebar-tab-icon';icon.innerHTML=librarySidebarIcon(tab.dataset.tab==='native-steam'?'steam':tab.dataset.tab==='in-steam'?'checkCircle':tab.dataset.tab==='unclassified'?'alert':tab.dataset.tab==='non-game'?'ban':'clock');tab.prepend(icon);}
 }
 for(const id of ['commit-button','edit-add-to-steam']){const button=$('#'+id);if(button&&!button.querySelector('.sidebar-steam-icon')){const icon=document.createElement('i');icon.className='sidebar-steam-icon';icon.innerHTML=librarySidebarIcon('steam');button.prepend(icon);}}
 for(const card of libraryCards()){
  if(card.dataset.nativeScanUnconfirmed==='true')continue;
  const image=card.querySelector('.cover-placeholder');if(!image||card.querySelector('.sidebar-card-check'))continue;
  const check=document.createElement('span');check.className='sidebar-card-check';check.setAttribute('aria-hidden','true');check.innerHTML=librarySidebarIcon('check');image.appendChild(check);
  const hint=document.createElement('span');hint.className='sidebar-card-edit';hint.setAttribute('aria-hidden','true');hint.innerHTML=libraryControls('<span class="controller-key controller-key--small" data-controller-key="X">X</span><span>编辑</span>');image.appendChild(hint);
 }
 const cards=libraryCards();const retained=cards.filter(card=>card.dataset.nativeScanUnconfirmed==='true').length;
 const offline=Array.isArray(snapshot.library?.offlineSteamLibraries)?snapshot.library.offlineSteamLibraries:[];
 const coverageNote=activeTab==='native-steam'?
   (offline.length?' · '+offline.length+' 个 Steam 库离线':'')+
   (snapshot.library?.nativeSteamInstallationUnavailable===true?(retained?' · '+retained+' 个待确认':' · Steam 安装状态待确认'):''):'';
 $('#library-result-count').textContent=libraryText(`${cards.length} 个游戏${coverageNote}`);
 syncLibrarySidebarDock();fitLibrarySidebarCards();
}
function librarySidebarMove(key){
 const state=librarySidebarState();if(!state)return false;
 const root=$('#library-view'),active=document.activeElement,all=visibleFocusables(root).filter(item=>!item.matches('.workspace-native-select')&&!item.closest('.workspace-dropdown-menu'));
 const card=activeLibraryCard(),aside=$('#library-sidebar');
 if(card&&state.page==='library'){
  const cards=navigableLibraryCards(),index=cards.indexOf(card),columns=Number(library.style.getPropertyValue('--library-columns'))||1,column=index%columns;let next=null;
  if(key==='ArrowLeft'){if(column)next=cards[index-1];else next=aside.querySelector('.page-tab.active');}
  else if(key==='ArrowRight'){if(column<columns-1)next=cards[index+1];}
  else if(key==='ArrowUp'){next=index>=columns?cards[index-columns]:$('#library-search');}
  else if(key==='ArrowDown'){next=cards[index+columns]||$('#library-dock-edit');}
  return focusWorkspaceElement(next)||true;
 }
 if(aside.contains(active)){
  if(key==='ArrowRight'){const from=active.getBoundingClientRect(),sameRow=visibleFocusables(aside).find(item=>{const box=item.getBoundingClientRect();return box.left>from.left+8&&Math.abs(box.top-from.top)<8;});if(sameRow)return focusWorkspaceElement(sameRow)||true;const target=state.page==='library'?libraryCards().find(item=>item.dataset.directory===state.lastCard)||libraryCards()[0]||$('#library-search'):visibleFocusables($('#library-management-page'))[0];return focusWorkspaceElement(target)||true;}
  return moveSpatialFocus(visibleFocusables(aside),key,active)||true;
 }
 if(active?.closest('#library-sidebar-dock')&&key==='ArrowUp'&&state.page==='library')return focusWorkspaceElement(libraryCards().find(item=>item.dataset.directory===state.lastCard)||libraryCards()[0]||$('#library-search'))||true;
 if(!all.includes(active))return focusWorkspaceElement(state.page==='library'?libraryCards()[0]||aside.querySelector('.page-tab.active'):visibleFocusables($('#library-management-page'))[0])||true;
 const next=spatialNavigationTarget(all.filter(item=>!aside.contains(item)),active,key);
 return focusWorkspaceElement(next||(key==='ArrowLeft'?aside.querySelector('.page-tab.active'):null))||true;
}
function installLibrarySidebar(){
 const root=$('#library-view');if(!root||root._sidebarState)return;
 root._sidebarState={page:'library',density:'standard',query:'',lastCard:''};root.dataset.libraryDensity='standard';
 document.body.classList.add('library-sidebar-shell');
 const heading=root.querySelector('.library-heading'),tabs=root.querySelector('.page-tabs'),menu=root.querySelector('.library-menu-row'),bar=root.querySelector('.steam-bar');
 const aside=document.createElement('aside');aside.id='library-sidebar';aside.setAttribute('aria-label',libraryText('游戏库导航'));aside.innerHTML=libraryControls('<div class="sidebar-library-brand">YeMan自定义游戏库</div><div class="sidebar-caption">游戏</div>');
 root.prepend(aside);aside.appendChild(tabs);
 const manage=document.createElement('div');manage.className='sidebar-management-actions';manage.innerHTML=libraryControls('<div class="sidebar-caption">管理</div>');
 for(const id of ['directory-settings','manual-game-settings'])manage.appendChild($('#'+id));
 const refresh=$('#refresh-artwork-button');aside.appendChild(manage);aside.appendChild(bar);
 const media=$('#media-download-progress');aside.appendChild(media);
 const workspace=document.createElement('div');workspace.className='library-sidebar-workspace';
 const main=document.createElement('div');main.id='library-main-page';main.className='library-sidebar-page';
 heading.querySelector('h1').id='library-main-title';heading.querySelector('.eyebrow').textContent=libraryText('YeMan自定义游戏库');$('#back-entry-button').textContent=libraryText('返回主程序');main.appendChild(heading);
 const tools=document.createElement('div');tools.className='library-sidebar-tools';tools.innerHTML=libraryControls('<label class="library-sidebar-search"><span>'+librarySidebarIcon('search')+'</span><input id="library-search" type="search" placeholder="搜索游戏名称…" aria-label="搜索游戏名称" autocomplete="off"></label><div class="library-sidebar-density" role="group" aria-label="封面密度"><button type="button" data-library-density="standard" class="active" aria-pressed="true">标准</button><button type="button" data-library-density="compact" aria-pressed="false">紧凑</button></div>');
 tools.insertBefore(refresh,tools.querySelector('.library-sidebar-density'));
  main.appendChild(tools);
 const meta=document.createElement('div');meta.className='library-sidebar-meta';meta.innerHTML=libraryControls('<span id="library-result-count"></span><span id="library-density-count"></span>');main.appendChild(meta);
 for(const id of ['in-steam-limitation','library-notice'])main.appendChild($('#'+id));
 const scroll=document.createElement('div');scroll.id='library-sidebar-scroll';scroll.append(library,$('#empty'));main.appendChild(scroll);workspace.appendChild(main);
 const management=document.createElement('section');management.id='library-management-page';management.className='library-sidebar-page hidden';management.innerHTML=libraryControls('<header class="library-management-heading"><button id="library-management-back" type="button" class="button ghost"><span class="controller-key sidebar-key key-b" data-controller-key="B">B</span>返回</button><div><div class="eyebrow">YeMan自定义游戏库 / 管理</div><h1 id="library-management-title">游戏库来源</h1></div></header><p id="library-management-description"></p><div id="library-management-content"></div>');
 for(const id of ['directory-settings-panel','manual-game-panel']){const panel=$('#'+id);panel.classList.remove('menu-popover-panel');panel.classList.add('library-management-panel');management.querySelector('#library-management-content').appendChild(panel);}
 workspace.appendChild(management);
 const dock=document.createElement('footer');dock.id='library-sidebar-dock';dock.innerHTML=libraryControls('<div id="library-dock-name"></div><div class="library-dock-actions"><button type="button" id="library-dock-select" class="button ghost"><span class="controller-key sidebar-key key-a" data-controller-key="A">A</span>选择</button><button type="button" id="library-dock-edit" class="button ghost"><span class="controller-key sidebar-key key-x" data-controller-key="X">X</span>编辑 / 单独加入</button><button type="button" id="library-dock-back" class="button ghost"><span class="controller-key sidebar-key key-b" data-controller-key="B">B</span><span data-library-back-label>返回</span></button></div>');workspace.appendChild(dock);
 root.append(aside,workspace);menu.remove();
 $('#directory-settings-toggle').setAttribute('aria-label',libraryText('游戏库来源'));$('#directory-settings-toggle').firstChild.textContent=libraryText('游戏库来源 ');
 $('#manual-game-settings-toggle').setAttribute('aria-label',libraryText('单独添加游戏'));$('#manual-game-settings-toggle').firstChild.textContent=libraryText('单独添加游戏 ');
 $('#pick-root-button').textContent=libraryText('选择游戏库目录');$('#pick-game-button').textContent=libraryText('选择游戏主程序');
 const search=$('#library-search');
 // This field is created after the static editor inputs are configured.
 // Reuse their explicit A/pointer entry and first-Back exit state.
 search.setAttribute('data-controller-input','');configureControllerTextInput(search);
 search.addEventListener('pointerdown',event=>{if(event.button===0)beginControllerTextInput(search);});
 search.addEventListener('blur',()=>finishControllerTextInput(search));
 search.addEventListener('input',event=>{root._sidebarState.query=event.target.value.trim().toLocaleLowerCase();renderLibrary();});
 search.addEventListener('keydown',event=>{if(event.key==='Enter'&&search.readOnly)return;if(event.key==='ArrowDown'||event.key==='Enter'){event.preventDefault();event.stopPropagation();focusWorkspaceElement(libraryCards()[0]);}});
 const densityButtons=tools.querySelectorAll('button[data-library-density]');
 densityButtons.forEach(button=>button.addEventListener('click',event=>applyLibrarySelection(event,()=>{
  const density=button.dataset.libraryDensity;
  if(root._sidebarState.page!=='library'||root._sidebarState.density===density)return false;
  root._sidebarState.density=density;root.dataset.libraryDensity=density;
  densityButtons.forEach(item=>{item.classList.toggle('active',item===button);item.setAttribute('aria-pressed',String(item===button));});
  fitLibrarySidebarCards();
  return true;
 })));
 $('#library-management-back').addEventListener('click',event=>librarySidebarPageClick('library',event,event.currentTarget));
 $('#library-dock-select').addEventListener('click',event=>selectLibraryGame(event,librarySidebarCurrentGame(),true));
 $('#library-dock-edit').addEventListener('click',()=>{const game=librarySidebarCurrentGame();if(game)openEdit(game);});
 $('#library-dock-back').addEventListener('click',event=>{if(root._sidebarState.page!=='library')librarySidebarPageClick('library',event,event.currentTarget);else focusWorkspaceElement(aside.querySelector('.page-tab.active'));});
 root.addEventListener('focusin',event=>{const card=event.target.closest('.game-card');if(card){root._sidebarState.lastCard=card.dataset.directory;syncLibrarySidebarDock();}});
 tabs.addEventListener('click',event=>{const tab=event.target.closest('.page-tab');if(tab&&root._sidebarState.page!=='library')librarySidebarPageClick('library',event,tab,false);});
 const observer=new ResizeObserver(()=>fitLibrarySidebarCards());observer.observe(scroll);
 window.addEventListener('pagehide',()=>observer.disconnect(),{once:true});
 syncLibrarySidebar();
}

function selectedVisibleSteamDirectories(){const selected=selectedSteamDirectories===null?new Set(defaultSelectedSteamDirectories()):selectedSteamDirectories;return mergedGames().filter(game=>category(game)==='in-steam'&&selected.has(keyFor(game))&&librarySidebarMatches(game)).map(keyFor);}
function decorateLibrarySteamButton(button){if(!librarySidebarState()||!button||button.querySelector('.sidebar-steam-icon'))return;const icon=document.createElement('i');icon.className='sidebar-steam-icon';icon.innerHTML=librarySidebarIcon('steam');button.prepend(icon);}
const LIBRARY_SIDEBAR_ICONS={"grid": "<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/>", "clock": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>", "checkCircle": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m7.5 12 3 3 6-6\"/>", "check": "<path d=\"m5 12 4 4L19 6\"/>", "alert": "<path d=\"M12 3 2 21h20L12 3Z\"/><path d=\"M12 9v5m0 3h.01\"/>", "ban": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m6 6 12 12\"/>", "search": "<circle cx=\"10.5\" cy=\"10.5\" r=\"6.5\"/><path d=\"m16 16 5 5\"/>", "steam": "<path fill=\"currentColor\" stroke=\"none\" opacity=\"0.66\" fill-rule=\"evenodd\" d=\"M11.7857 0.378L11.4429 0.4271 10.8429 0.4321 10.6714 0.5083 10.0714 0.5212 9.9857 0.5787 9.3 0.7033 9.2143 0.764 9.0429 0.7755 8.6143 0.9385 8.4429 0.9503 8.1 1.1065 7.9286 1.123 7.8429 1.1917 7.5 1.2942 6.4714 1.8083 5.9571 2.1346 5.8714 2.1512 5.7 2.3044 5.6143 2.3242 5.1 2.7384 4.9286 2.833 4.5857 3.1659 4.4143 3.261 3.3438 4.3286 2.4951 5.4429 2.214 5.9571 2.0654 6.1286 1.9631 6.3857 1.7303 6.7286 1.5343 7.2429 1.3802 7.5 1.3456 7.6714 1.2116 7.9286 1.1894 8.1 1.1227 8.1857 1.1056 8.3571 1.0373 8.4429 1.0098 8.6143 0.9498 8.7 0.9341 8.9571 0.8659 9.0429 0.8522 9.2143 0.7755 9.3857 0.757 9.6429 0.6874 9.8143 0.6819 10.0714 0.6052 10.2429 0.5978 10.7571 0.5163 11.0143 0.5145 12.6429 0.5879 12.9 0.6015 13.4143 0.6819 13.6714 0.6929 14.0143 0.7548 14.1 0.7805 14.4429 0.8346 14.5286 0.8659 14.7857 0.9341 14.8714 0.9516 15.1286 1.019 15.2143 1.0373 15.3857 1.1056 15.4714 1.2081 15.9 1.2744 15.9857 1.3793 16.3286 1.5341 16.5857 1.7228 17.1 2.1346 17.7857 2.1512 17.8714 2.9188 18.9857 3.3857 19.5422 4.4602 20.6143 5.8714 21.6774 7.3286 22.4484 7.5 22.4659 7.9286 22.706 8.2714 22.8085 8.3571 22.877 8.8714 22.9815 8.9571 23.0487 9.2143 23.0612 9.3857 23.1385 9.5571 23.1544 9.6429 23.2202 9.9857 23.2373 10.0714 23.3056 10.5 23.3266 10.7571 23.3975 11.4429 23.4101 11.7 23.4835 12.3 23.485 12.6429 23.4033 13.2429 23.3975 13.5857 23.3163 13.9286 23.3074 14.1 23.2306 14.4429 23.2188 14.5286 23.1544 14.7857 23.1396 14.9571 23.0623 15.4714 22.9627 15.5571 22.8944 15.7286 22.8672 15.9857 22.7326 16.3286 22.6216 16.5857 22.4723 16.7571 22.4484 17.6143 22.0203 18.3 21.593 18.4714 21.4369 18.5571 21.4203 18.8143 21.2501 18.9857 21.0881 19.1571 20.994 19.7571 20.4295 19.8429 20.3939 20.3131 19.9286 20.9953 19.1571 21.0904 18.9857 21.3371 18.7286 21.5872 18.3857 21.9512 17.7 22.1889 17.3571 22.5289 16.6714 22.6369 16.3286 22.7058 16.2429 23.1382 14.9571 23.1483 14.7857 23.2251 14.6143 23.2389 14.3571 23.3115 14.1857 23.3173 14.0143 23.3945 13.8429 23.4007 13.4143 23.4847 13.1571 23.4875 12.6429 23.5662 12.2143 23.5707 11.8714 23.4923 11.3571 23.4832 10.7571 23.4066 10.5857 23.3945 9.9857 23.2338 9.4714 23.2242 9.2143 23.1472 9.0429 23.1374 8.8714 22.7056 7.5857 22.5557 7.3286 22.3629 6.8143 21.9512 6.1286 21.9346 6.0429 21.7826 5.8714 21.4915 5.3571 20.9945 4.6714 20.6629 4.3286 20.4833 4.0714 20.0568 3.6429 19.7571 3.4219 19.2429 2.9198 19.0714 2.825 18.5571 2.4119 18.0429 2.131 17.8714 1.9797 17.2714 1.6864 17.1 1.5623 16.9286 1.5211 16.1571 1.1479 15.0429 0.7761 14.4429 0.6691 14.3571 0.6091 14.1 0.5956 13.9286 0.5184 13.4143 0.5091 13.2429 0.4318ZM10.8429 2.233L10.6714 2.3099 10.4143 2.3305 10.2429 2.3967 9.9857 2.402 9.8143 2.4786 9.5571 2.4944 9.4714 2.5627 8.9571 2.6789 8.5286 2.8371 8.4429 2.9058 8.2714 2.9412 7.7571 3.1802 6.9857 3.6075 6.4714 3.9489 6.3 4.106 6.2143 4.1226 5.7 4.5438 4.9739 5.2714 4.3821 5.9571 3.7787 6.8143 3.0944 8.1 3.0695 8.2714 2.923 8.5286 2.9056 8.7 2.8373 8.7857 2.7478 9.0429 2.5627 9.9 2.4953 9.9857 2.483 10.4143 2.4121 10.5857 2.3951 11.1 2.3326 11.2714 2.4429 11.3917 2.6143 11.4747 2.9571 11.5843 3.3857 11.8198 3.5571 11.8373 3.9857 12.077 4.1571 12.0944 4.4143 12.2484 4.5857 12.2659 5.0143 12.5058 5.3571 12.6083 5.7857 12.8484 5.9571 12.8659 6.2143 13.0197 6.5571 13.124 6.8143 13.277 6.9857 13.277 7.1571 13.1226 7.6714 12.9346 7.7571 12.8659 8.1857 12.8549 8.6143 12.7357 11.1309 9.1286 11.1516 8.7 11.2128 8.6143 11.2332 8.3571 11.3897 8.0143 11.4087 7.8429 11.5797 7.5 12.0033 6.9 12.3857 6.5193 12.5571 6.4247 12.7286 6.2654 13.4143 5.923 13.5857 5.9036 13.6714 5.837 13.8429 5.8256 14.0143 5.7523 14.3571 5.7351 14.6143 5.6571 14.8714 5.6691 15.0429 5.7393 15.3 5.7451 15.4714 5.8155 15.7286 5.8462 16.3286 6.094 16.6714 6.3353 16.7571 6.3572 17.1857 6.7562 17.5631 7.1571 17.5797 7.2429 17.8203 7.5857 18.0085 8.1 18.077 8.1857 18.0964 8.4429 18.163 8.5286 18.1742 8.7857 18.2549 9.0429 18.2567 9.5571 18.1752 9.8143 18.1659 9.9857 18.0892 10.1571 18.0802 10.3286 17.7346 11.1 17.4827 11.4429 16.9286 12 16.5 12.331 15.9857 12.5913 15.8143 12.6052 15.4714 12.7544 14.8714 12.7943 14.3571 13.1187 14.1857 13.2797 13.7571 13.5489 12.9857 14.1374 12.6429 14.3327 12.2143 14.6499 12.1286 14.6725 11.3571 15.2491 11.2714 15.2698 11.1535 15.3857 11.1406 15.9 11.0638 16.0714 11.029 16.3286 10.7917 16.8429 10.6226 17.1 10.2429 17.4836 9.6429 17.888 9.4714 17.9228 9.3857 17.9917 9.1286 18.0819 8.9571 18.0893 8.7857 18.1627 8.2714 18.17 8.0143 18.0887 7.8429 18.0788 7.4143 17.9096 6.8143 17.5659 6.4356 17.1857 6.1045 16.6714 6.077 16.5 6.0087 16.4143 5.9198 16.1571 5.9024 15.9 5.7857 15.7214 5.0143 15.421 4.7571 15.2659 4.5857 15.2484 4.3286 15.0946 3.9857 14.9915 3.7286 14.8373 3.5571 14.8198 3.1286 14.5799 2.7 14.4244 2.6685 14.5286 2.7346 14.6143 2.7483 14.7857 2.8373 15.0429 2.9056 15.1286 2.923 15.3 3.0605 15.5571 3.0944 15.7286 3.3329 16.1571 3.3599 16.3286 3.4974 16.5 3.7009 16.9286 4.2709 17.7 4.2932 17.7857 4.717 18.3 5.6581 19.2429 6.4714 19.8797 7.4143 20.4774 8.2714 20.9036 8.4429 20.923 8.7 21.077 8.8714 21.0941 8.9571 21.1608 9.5571 21.3377 9.8143 21.3519 9.9857 21.4261 10.1571 21.4373 10.2429 21.5056 10.7571 21.5291 10.8429 21.5925 10.9286 21.5995 12.0429 21.6336 13.2429 21.5894 13.3286 21.5227 13.7571 21.5056 13.8429 21.4373 14.1 21.4229 14.2714 21.3495 14.5286 21.3341 14.6143 21.2659 14.8714 21.2386 15.1286 21.1027 15.3857 21.0622 16.6714 20.4774 16.8429 20.3226 17.1 20.2159 17.5286 19.894 17.6143 19.8774 17.8714 19.6369 17.9571 19.6203 18.4714 19.1882 19.1134 18.5571 19.6957 17.8714 19.7213 17.7857 20.1364 17.2714 20.8201 16.0714 21.1681 15.2143 21.2765 14.7857 21.3359 14.7 21.3516 14.5286 21.4198 14.4429 21.4326 14.1857 21.5957 13.6714 21.6066 13.2429 21.6832 13.0714 21.6842 10.8429 21.6156 10.6714 21.5957 10.1571 21.4335 9.6429 21.4211 9.3857 21.3582 9.3 21.2517 8.8714 20.9942 8.1857 20.8426 7.9286 20.8169 7.7571 20.5619 7.2429 19.9797 6.3857 19.9631 6.3 19.8083 6.1286 19.7571 6.0016 18.7714 4.9286 18.0429 4.2902 16.9286 3.5226 16.8429 3.506 16.6714 3.3567 15.9857 3.0774 15.7286 2.9228 15.3857 2.8176 15.3 2.7509 15.1286 2.7341 15.0429 2.6659 14.6143 2.563 14.5286 2.4951 14.1857 2.4788 14.1 2.4208 13.8429 2.3937 13.6714 2.3165 13.3286 2.312 13.1571 2.2349ZM14.4429 6.6097L14.3571 6.6763 14.0143 6.7047 13.5 6.8851 12.9857 7.2227 12.6915 7.5 12.3512 8.0143 12.1854 8.3571 12.1659 8.5286 12.0885 8.7 12.0887 9.8143 12.1659 9.9857 12.1814 10.1571 12.4338 10.6714 12.6869 11.0143 12.9857 11.3104 13.5 11.6486 13.8429 11.7512 13.9286 11.8198 14.2714 11.8357 14.4429 11.9123 14.9571 11.908 15.1286 11.8308 15.3857 11.8237 15.9857 11.5631 16.2844 11.3571 16.8765 10.7571 17.1341 10.2429 17.2358 9.8143 17.2973 9.7286 17.3056 8.8714 17.2382 8.7857 17.1341 8.2714 16.9631 7.9286 16.7571 7.6295 16.2429 7.1327 15.8143 6.8679 15.3 6.6944 15.0429 6.6788 14.8714 6.602ZM14.5286 7.4687L14.3571 7.5409 14.1 7.5516 13.7571 7.7226 13.3841 8.0143 13.0373 8.5286 13.0198 8.7 12.9516 8.7857 12.8839 9.3857 13.0373 9.9857 13.2771 10.3286 13.2969 10.4143 13.5 10.6247 14.1 10.9627 14.5286 11.0552 14.8714 11.0528 15.4714 10.8774 15.7705 10.6714 16.1814 10.2429 16.3516 9.9 16.3802 9.7286 16.4484 9.6429 16.4549 8.9571 16.3427 8.6143 16.1093 8.1857 15.7286 7.806 15.2143 7.5464 14.9571 7.5263 14.7857 7.4584ZM8.1857 13.7351L8.1857 13.7935 8.2714 13.8783 8.9105 14.1857 9.1654 14.4429 9.3195 14.7 9.4283 15.0429 9.4273 15.5571 9.3346 15.8143 9.2143 16.0269 8.7857 16.4488 8.3571 16.6185 7.8429 16.6163 7.3286 16.4286 7.1571 16.3103 7.0714 16.291 6.9663 16.3286 7.3286 16.7662 7.5857 16.9631 7.8477 17.1 8.2714 17.2268 8.7857 17.2198 8.8714 17.1516 9.1286 17.1221 9.6429 16.7948 10.0226 16.3286 10.1988 15.9 10.19 14.9571 9.9346 14.4429 9.4714 13.9797 9.1286 13.8044 8.9571 13.7916 8.8714 13.7237Z\"/>"};
installLibrarySidebar();
