# Git 模拟发布规程（YeManCC 主线）

**模拟用来发现问题，不提供正式发货源码、ZIP 或安装器。** 唯一产品来源是本地新主线 `G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC`（快速导出用的同一主线）。不把旧 GitHub `main`、旧工作树、历史模拟包或不属于新主线的功能补丁合回产品。远端 `main` 可用于检查正式候选能否快进，但不能补产品文件。

### 完整模拟要提前发现的正式故障

目标是减少正式发布时的返工。正式发布重新从最新本地主线冻结并独立构建，不复用模拟的源码快照、构建回执或安装包。

1. 冻结前运行 `tools/ensure-fanhost-source-baseline.ps1 -DryRun` 并审查来源变化。用 `tools/test-release-generated-inputs.ps1` 在长编译前只读核对 FanLab 源基线、HC 能力目录、消费索引、电池契约和嵌入脚本。旧数据冲突先核对生产源，再按生成器更新对应文件。模拟目录不得手补缺失输入。
2. 完整模拟在编译前用 `tools/test-local-release-gates.ps1` 替换只读 HTTP 响应，调用正式的预检及托管准备验收脚本。用当前候选核对正常分支、标签冲突、草稿、main 漂移、分支限制、错误提交、只跑前检、过期或异常附件等。模拟响应存入 `offline-release-gates`，不能作为线上授权、远端真实状态或同 SHA 托管准备通过的证明。
   生成版本头后跑 `tools/test-release-updater.ps1`：版本及升级策略、旧断点和坏包、真实窗口消息循环、握手超时及回滚。新窗口须在同一页面连续两次响应；首次响应后卡死也不得发布启动成功标记。只操作夹具进程。保留旧失败记录，普通快速导出及完整产品夹具范围不变。
3. 本地完整模拟与 GitHub 准备、正式作业共同调用 `test-release-outputs.ps1`、`new-release-attachments.ps1`、`test-release-declaration.ps1`、`test-release-attachments.ps1`。检查目录、根清单、程序 ZIP、冻结源码 ZIP、版本和校验表。按冻结提交重新导出 Git 树，逐项核对源码 ZIP 的路径、唯一性、长度及解压后 SHA-256，不以 ZIP 注释代替内容验证。只允许正式模式用真实版本标签生成源码包。
4. 完整模拟在隔离根下新建 `delivery-*`，将四附件复制到独立目录后重新验证。从候选提交独立检出两份版本文件并移除远端；与正式流程共用 `tools/release-main-manifest.ps1`，回写前拒绝同版异提交，回写后核对提交、清单原始字节及 package.json 的 Git blob。隔离仓还要证明只改了 version.json、父提交等于候选，随后演练快速导出基线、安装器构建、`--validate` 及内嵌 ZIP 哈希验证。需要本机安装器原料。任何缺失均按该阶段失败记录；不触发正式发布、后台下载、安装或设备操作。
   新发布清单的 `packageBytes` 由实际 ZIP 生成，发布前逐包核对。在线更新只有在新鲜官方清单的版本和 SHA 一致时，才用它识别未下载完的短文件；旧清单及离线恢复继续校验实际内容，最终验收始终以完整 SHA-256 为准。
5. 安装器构建前，`tools/test-local-workspace-handoff.ps1` 在另一处临时目录演练日常快导同步。使用和工作区入口相同的 `tools/sync-workspace-quick-export.ps1`，只把 GitHub GET 换成隔离输入。覆盖旧版本、同步中断、基线损坏、并行改动、同版换包、旧快照、锁和降级。模拟不接触真实快导目录。
6. 安装器解包验证完成后，`tools/test-release-installer-download.mjs` 使用当次生成的安装器和正式下载模块，在隔离目录校验附件标识、并行探测、失败回退、中文命名及已存在文件处理。只使用本地数据流，不连接外网。正式发布脚本把已核验的 Release ID、附件 ID、大小及 SHA-256 交给后台下载器；下载端读回不一致则在探测前拒绝。启动回执只代表进程已启动，完成须另看下载日志。
7. 编译前用 `tools/test-release-readback-retry.ps1` 向正式附件回读脚本注入传输中断、短包、错误摘要及发布后换件等故障；组包后再用真实四附件作本地读回，校验通过后才演练正式清单回写。
8. 编译前的 `updater-relaunch-cycle` 用 Windows PowerShell 5.1 执行当前助手的启动和回滚分支，测试专用进程经历旧窗口卡死、新窗口卡死、旧文件恢复、旧窗口重启和再次提交。核对恢复进程与下一轮父进程相同，并单独记录 journal 状态。仅测试自建文件和进程，不操作管理员 ACL、真实设备或现场程序。组包后的 `package-install-rollback` 使用本次 ZIP 演练文件替换、用户数据保留和两种健康检查失败，健康标记是模拟输入。两者不能相互替代。
9. 发布检查 `test-release-updater.ps1` 在本地和托管编译前运行同一套更新检查。覆盖 Raw 发送超时、连接中断、备用 API 不可用、旧版本、同版哈希冲突和取消。除已有回执外，查看 `updater-release/receipt.json` 中的 `archiveRetry`、`policyRace`、`manualPriority` 和 `archivePower`：
   - 旧安装失败可直接核验原缓存；恢复时注入虚高版本和同版不同摘要，确认它们不能覆盖本轮已收到的官方清单。
   - 后台下载 A 时手动查到 B，先等待 A 终止，再让 B 占用缓存；A 的迟到进度不能把 B 标成已完成。
   - 镜像有断点时分别返回 HTTP 408、425、429、500、502、503、504。官方源可用时必须验证区间、强 ETag 与总长并完成整包 SHA 校验；两端都失败时仍保留原断点和来源。
   - 系统工具可以列目录、却在解压中失败时，只允许在原时间预算内换一次读取器，重新验证并使用独立目录。拒绝危险条目、切换中断电、再次失败均不得启动安装助手。
   以上使用隔离文件、模拟网络与 IPC；回执不代表已通过用户实网、真机安装或 GitHub 托管验证。修改读包逻辑时另用正式 ZIP 在隔离目录逐文件核对，不能用模拟回执代替。
10. 旧客户端入站升级不使用新包里的解压器。生成输入预检及正式组包必须使用 `tools/release-legacy-zip-names.ps1`：在计算包身份前固定三份兼容脚本的扩展名大小写，Windows 默认目录下保持同一路径；完成后检查真实 ZIP 的 Windows 忽略大小写重复项和旧版有损列表的逐字节重名。不要手工改已发布 ZIP、跳过校验或因名称冲突删除退休脚本。若调整路径，另用保留的 0.0.50/54 读取逻辑测试普通和有损两种目录列表，核对历史调用路径与内容。
11. 查看更新检查的清单双 5xx、取消/撤销、游戏中手动检查，以及安装助手生成的回执及 Native 读回 `traceProjection`。双 500/502/503/504（两次均在该集合内）最多再用一个未用过的官方主机/Windows 代理组合，不能重置总预算。`upgradeV1` 表示发起升级的版本、构建前缀和读包器，不代表目标进程已启动。只有匹配事务才能带出该摘要。`update-prior-install-observed` 是观察到与受保护记录匹配的历史失败，不等于发生了新失败。诊断缺失、过期和无效均不得决定升级许可。
12. 本地结果不能证明 GitHub 上传权限、公开 CDN 可读、远端 main 回写、真实安装或驱动健康。仍需同 SHA 的托管完整准备及正式回读。

## 0.0.48 为什么拖长

| 环节 | 实际发生的事 | 下次在哪拦截 |
| --- | --- | --- |
| 路径 | 第一次托管准备把风扇夹具证据路径绑定开发机 `G:`；Windows runner 在 `D:`（run `48308273570`）。 | 本地使用 G 盘工作区内独立的隔离检出和证据目录；再用真实 runner 验证 `RUNNER_TEMP`。 |
| 快照 | 第二次遗漏 12 个实际构建输入，包括 `CustomSteamLibrary/package-manifest.json` 和索引文件（run `48309217581`）。 | 冻结时按清单审查排除项；干净检出先验清单和文件，再还原依赖。 |
| 编译 | 第三次才在托管 Native 编译发现七处旧陀螺仪函数名（run `48312187136`）。旧本地模拟只有前检，没有完整 Native 编译或组包。 | 托管前对同一 SHA 跑本地完整 `FastRelease`，实际编译 Native 和子组件。 |
| 正常作业 | 成功的托管完整准备为 **18 分 04 秒**，正式作业 **18 分 34 秒**；这两项是整个作业时长，不是纯编译。 | 本地抢先拦构建失败；只对本地整包通过的候选跑完整托管准备，正式仍需独立实跑。 |
| 传输与校验 | 约 430 MB 的准备 artifact 下载不稳，公开 ZIP 下载也有断流；另有一次把源码归档中的 Git blob 与工作树换行字节比较而误拒。 | 预留续传；按同一远端资产的长度及完整 SHA-256 验收。源码 ZIP 按候选 Git 树及 blob 校验，不用可变工作树。 |

历史原件在 `G:\YeManCC-Work\Isolated\Rel048`：`GIT-PREPARE-POSTMORTEM.zh-CN.md`、`LOCAL-FULL-R4.json`、`HOSTED-FULL-PREPARE.json`、`WATCH-PREPARE-R4.log`、`WATCH-FORMAL-R4.log`、`PUBLIC-READBACK.json`、`FINAL-DELIVERY-READBACK.json`。成功准备 run `48314066879`，正式 run `48324300008`。这些是该候选的历史回执，不能给后续候选记通过。

## 1. 冻结：从新主线的实际文件造候选

本地模拟使用 `tools/new-local-release-candidate.mjs`，目标版本必须高于主线当前版本。先加载发布环境，在复制前检查 Steam 子包、来源索引和生成文件。工具只预览 FanLab 差异，发现不一致就保留 `freeze.log` 并停止；核对来源后按项目生成器更新，使用新目录重试。工作区文件清单和哈希、删除项、排除项写入 `inputs.json`，成功提交记入 `freeze.json`。不得把此离线仓当成正式发货源码。

在工作区根目录的 PowerShell 7 会话执行，先设置本次 `$targetVersion`。默认收录所有非忽略文件；如有确认不属于构建输入的本机临时文件，用 `--exclude=精确相对路径` 逐项指定，仅允许未跟踪文件。遇到前导双横线的异常文件名会要求先审查。

```powershell
$mainline = (Resolve-Path 'Mainline/YeManCC-source/YeManCC').Path
. 'Environment/Bootstrap/Enter-YmccReleaseEnvironment.ps1' -ProjectRoot $mainline | Out-Null
$id = [guid]::NewGuid().ToString('N').Substring(0,8)
$freeze = "G:\YeManCC-Work\Isolated\YMF-$id"
$scratch = "G:\YeManCC-Work\Isolated\YMC-$id"
$env:TEMP = $env:TMP = $env:TMPDIR = (New-Item -ItemType Directory -Path "G:\YeManCC-Work\Isolated\YMT-$id").FullName
$env:pnpm_config_store_dir = 'G:\YeManCC-Work\Environment\Dependency-Caches\pnpm-store-v11'
$env:pnpm_config_cache_dir = $env:npm_config_cache = Join-Path $env:TEMP 'cache'
$env:DOTNET_CLI_HOME = Join-Path $env:TEMP 'dotnet'
$env:NUGET_PACKAGES = 'G:\YeManCC-Work\Environment\Dependency-Caches\nuget-hc-candidate-global-packages'
$env:NUGET_HTTP_CACHE_PATH = Join-Path $env:TEMP 'http'
$excludeArgs = @() # 仅填本轮已审查的 --exclude=... 参数
& node (Join-Path $mainline 'tools/new-local-release-candidate.mjs') $targetVersion $freeze @excludeArgs
if ($LASTEXITCODE) { throw "冻结失败，检查 $freeze\freeze.log" }
$pin = Get-Content -LiteralPath (Join-Path $freeze 'freeze.json') -Raw | ConvertFrom-Json
if ($pin.status -cne 'LOCAL_CANDIDATE_FROZEN' -or $pin.version -cne $targetVersion) { throw '候选未确认' }
$candidateRepo = $pin.candidate
$sha = $pin.commit
$logPath = Join-Path $freeze 'local-ci.log'
```

若冻结失败，先看 `freeze.json` 的 `stage` 和 `blockers`，再对照 `freeze.log`。工具会在复制前一起检查排除项、异常文件名、来源和生成文件；这些独立检查有一项失败就不会复制。版本不符、仓库身份异常、未解决的合并冲突等仍直接停止。修正后用新目录重试，不要放宽风扇来源、载荷或文件清单检查。

随后执行第 2 节的完整模拟。冻结成功仅代表建立了候选，编译和发布均尚未执行。

1. 先确定本次目标版本和范围。核对 `package.json`、`version.json`、对应 `docs/release-notes/v<版本>.md`。构建入口、安装器版本须随候选/已验 ZIP 派生，不把上一版写死在 `build.ps1` 或便捷脚本里。快导正式基线只在正式公开回读后写入；模拟只做只读比较或在隔离副本演练。
2. 在主线记录 `HEAD`、索引及文件清单（`git ls-files -z --cached --others --exclude-standard`）；同时审查跟踪删除、非忽略新文件和任何被忽略但由发布清单引用的输入。对忽略的必需输入不得顺手借本机副本；应由来源方确认正本、许可证/归档和锁定哈希后纳入候选。不要把 `node_modules`、生成的版本文件、本机编译缓存、日志或旧 `Release` 带进去。
3. 把批准的文件按实际内容复制到**独立 Git 仓**，保留删除，记录选入、排除、路径、大小和 SHA-256；再读活动主线核对清单和内容，发现并行变动就重抓。快照到 Git 树有换行过滤时，分别保留原始文件与 blob 证据。若以旧远端 `main` 为父节点，须把候选树完整替换为批准的新主线快照，核实没有沿用旧树遗留文件；不在主线暂存或合并别的任务。
4. 提交冻结候选，保存完整 SHA、树 ID 和来源证据，对照发布所需的风扇获批归档、锁定依赖、TDP 源侧清单，以及 Steam 子包清单与每个索引文件。核对适用的发布工具也已纳入冻结提交；在主线工作树里看得到不等于干净检出能看到。构建期间保留固定候选的 Git 引用，禁止改写候选或只在构建目录补文件。

## 2. 本地：前检和完整模拟分开记账

**日常说「做一次 Git 模拟发布」，默认执行完整本地模拟。** 只有明确要求快速筛查才用前检；托管准备另按授权执行。

| 级别 | 入口、完成条件 | 不代表 |
| --- | --- | --- |
| 快速前检 | 本地入口不传 `-FullPackage`。干净检出固定 SHA，检查版本、锁定输入、工具链，冻结依赖还原，跑共享风扇/前端与类型检查。回执 `PASS_LOCAL_CI_PRECHECK_ONLY`。 | 未实际编译 Native 或组包，不能称「模拟发布通过」。 |
| 完整本地模拟 | 本地入口加 `-FullPackage`。在前检后从该检出调用正式 `tools/publish.ps1 -FastRelease`，编译 Native 和子组件、打包，再核对实际 ZIP 哈希、内外版本/EXE 版本及 Fan Host V2。成功时 `PASS_LOCAL_FULL_PACKAGE`。 | 不是 GitHub Actions 通过，不是完整产品夹具、真实硬件或安装验收。 |
| 托管完整准备 | 仅在范围含 GitHub 时推隔离准备分支；同一 SHA 的 `release-prepare.yml` 手动启用 `build_packages=true`，实际下载并核完准备附件，才记托管准备通过。 | 不是正式发布，不证明发版 token 写权限、公开下载或 `main` 回写成功。 |

在专用 PowerShell 7 会话准备与冻结候选工作流一致的 Node、pnpm、.NET 和 VS 2022/MSVC x64；以候选的工作流及 `global.json` 为准。本机可用工作区的 `Environment/Bootstrap/Enter-YmccReleaseEnvironment.ps1 -ProjectRoot <候选目录>` 配置工具，无需改系统 PATH。新建**仓库外、非目录链接**的短工作路径，本地演练仅使用 G 盘工作区 Isolated 下的独立临时根；真实 runner 差异由下一节实测。不要用已有 `node_modules`、Build 或 Release 续作。脚本使用冻结提交中的构建脚本，不用主线工作树的后续文件覆盖。在已安装 YeManCC 的机器上，仍须警惕旧包装脚本的本机依赖回退；要确认没有借到开发机已安装文件，使用无产品安装的隔离 Windows 环境或真实 runner。

```powershell
# 变量由本轮冻结步骤给出：$mainline、$candidateRepo、$sha、$scratch、$logPath。
# $scratch 尚不存在；$logPath 的父目录已存在、且不在 $scratch 内。
& (Join-Path $candidateRepo 'tools/test-local-github-release.ps1') `
  -CandidateRepo $candidateRepo -ExpectedCommit $sha -ScratchRoot $scratch -FullPackage `
  *>&1 | Tee-Object -FilePath $logPath
```

`local-ci-full-package.json`、`msvc.json`、`Build/Validation/ExportIdentity/PACKAGE-VERSION-READBACK.json` 和 `Release/Packages/YeManCC.zip` 留在隔离工作根；前检有单独的 `local-ci-precheck.json`。日志及 JSON 记首个失败阶段、退出信息、SHA、版本、工具链和用时；完整构建/打包共同计时，需拆分时用相同 `FastRelease` 日志中的构建、组包边界。构建会在隔离检出中刷新少量跟踪的生成载荷（例如 Steam 子包及清单）；只允许已审查的原地生成文件，列出路径，不把生成后的工作树当成冻结的源码或回写主线。对本次更改跑针对性回归（例如默认值及已保存设置不被覆盖、包内 DLL 行为），并标注测的是哪份 ZIP。若修改快照工具或发布输入门，至少验证「删除 Steam 子包清单」和「删除一个索引文件」两个反例在构建前失败，不能靠本机缓存或安装目录补齐。

## 3. 托管：同一 SHA、同一正式构建路径、下载后验收

- **纯本地模拟不推送。** 有托管模拟的授权时，用仅用于准备的唯一 `release-preparation/<版本>-<本轮标识>` 分支指向已本地通过的 SHA；只推这个 ref，不推 `main`、tag 或任何发布附件。分支 push 默认是前检，须另从该分支手动运行 `release-prepare.yml` 并明确传 `build_packages=true`。记下确切 run ID、SHA、工作流及 `packages-built` 状态；不得取“最新成功”代替本轮。候选版本已被使用则记录阻塞，不清旧 tag/Release、不覆盖、不绕过门禁。
- 以托管工作流/公共 action 为正式构建、runner 兼容性和远端前检的权威入口。核对非空的准备 artifact 确属该 run/SHA；`tools/verify-release-preparation-run.ps1` 可核对成功的 dispatch 与 artifact 存在，**不负责下载或字节验收**。
- 下载并验收四件：`YeManCC.zip`、`YeManCC-source-v<版本>.zip`、`version.json`、`SHA256SUMS.txt`。先校验外层 artifact 的资产身份、长度、可获得的官方 digest；再按校验表核三份文件及内外版本、ZIP 布局、必需成员和真实包内二进制。源码成员按 `git ls-tree`/Git blob 校验，考虑受审查的归档属性，不能直接跟工作树 CRLF 比。不同构建的 ZIP 不要求逐字节相同；每份产物必须与其自身远端 digest/校验表一致，且绑定同一候选 SHA 和产品版。
- 下载不稳时，在同一资产 ID 上续传/分段并重新验总长度和全量 SHA-256；无可确认的资产身份或校验不符就停止。若正式公开 CDN 需要中转，只允许回下载原远端字节并按原 digest 验，不重打包、不拿本地同版本补。分别记录 CI 排队、前检、编译、组包、上传、下载/重试和校验时间；传输重试不能变成重跑编译。
- **停止规则：** 路径、锁定输入、版本、编译、ZIP/安装器身份或回归失败，都保存首因与原回执。修候选必须换 SHA，重做本地完整和同 SHA 托管完整；纯网络中断可在身份不变时续传，不继承不同 SHA 的通过。只跑到某一步就在回执中写该步，其余为 `NOT_RUN` 或未通过。

## 4. 安装器与快导：隔离演练和正式交付不要混

- **模拟**：可用已核验的本轮托管准备 ZIP 和同一份清单演练后续消费；没有托管时只能标明使用本地模拟包。只在隔离副本演练版本同步，不写主线版本或正式 `CURRENT-QUICK-EXPORT-BASELINE.json`。从同 SHA 的 `installer/build.ps1` 显式传入 ZIP、清单及仓库外的隔离 `-BuildRoot`；脚本要求的其他安装器输入先核准，不借旧安装器替代。核对程序版本、安装器修订和 EXE 文件版本，只运行 `--validate <新隔离目录>`，核对析出 `program.zip` 的 SHA-256 与输入 ZIP 一致。不安装、不部署、不中途启动产品或改设备配置，也不上传模拟安装器。
- **正式**：需要单独放行，且同一冻结 SHA 已完成本地整包和托管准备回读。按 [GitHub 正式发布](github-release-preflight.md) 核对远端和发版权限后发布；先从公开 GitHub Release 下载并核验原始 ZIP/清单/校验表，再同步本地快速导出版本与正式基线（保护并行编辑），最后只用这份公开 ZIP 构建、验证并发布安装器。交付时同时给 `YeManCC.zip` 和 `安装野蛮控制台YeManCC-<程序版>-<安装器修订>.exe`，不拿模拟或快速导出的 ZIP 替代公开原件。

### 本机发布后回下载

在本次冻结源码目录运行 `pwsh -File tools/receive-release-attachments.ps1 -WorkspaceRoot <本轮工作区> -DownloadRoot <本轮新目录> -Tag v<版本>`。本机默认从 GitHub 读两次发布记录，程序和源码 ZIP 使用与安装包共用的加速下载器，清单及校验表从官方获取。核对发布 ID、附件 ID、大小、全量 SHA-256 后再同步快导和制作安装器。托管和模拟继续使用各自传入的传输方式。模拟发布另用两个实际 ZIP 测试加速入口和错误附件拒绝。

安装包仍由发布脚本在后台下载，目标为 `Deliverables/YeManCC完整安装包exe`。核对下载日志和落盘摘要后才记录完成。已存在且校验通过时直接复用。遇到高峰波动，分别记录每次切线时的偏移量、整包总耗时和最终摘要。短区间测速只能说明当次区间表现。
