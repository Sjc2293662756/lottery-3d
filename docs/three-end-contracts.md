# 三端数据与接口设计

本文为[三端实施方案](three-end-plan.md)的目标设计。首版实际接口以 [events.mjs](../server/events.mjs) 为准，部分操作合并到同一活动路由。旧服务见 [meeting.mjs](../server/meeting.mjs)，运行说明见[三端联机版指南](events.md)。

## 1. 部署边界和数据流

前端沿用 React 19、TypeScript 和 Vite。后端使用 Node.js、Express 和 MySQL InnoDB，建议通过 `mysql2/promise` 连接池执行参数化查询。三个前端入口按需加载，共用设计变量、数据类型、请求封装和校验规则。首版沿用增量轮询，实测延迟或带宽达不到目标后再评估事件推送。事务、索引及迁移约束见 [MySQL 专项设计](three-end-mysql.md)。

```mermaid
flowchart LR
    A["工作人员 /admin"] -->|配置、审核、锁定| S["活动服务"]
    P["嘉宾 /h5"] -->|签到、查本人结果| S
    R["核销员 /h5/redeem"] -->|查验、确认| S
    S --> D[("MySQL · 活动与业务记录")]
    S --> F["受控素材目录或对象存储"]
    S -->|签到增量、冻结名单、奖项| W["展示窗 /screen"]
    C["同机控制窗"] <-->|命令与状态| W
    W -->|每轮先保存| L[("本机进度和媒体")]
    W -->|揭晓后提交有效结果| S
```

| 数据 | 唯一写入者 | 消费方与时机 |
| --- | --- | --- |
| 活动、人员、奖项、媒体版本、审核与锁定名单 | 活动服务 | 后台提交变更。展示窗按版本读取。手机只取公开说明和个人状态 |
| 抽取顺序、随机状态、完整抽奖流水、运行阶段 | 绑定的正式展示窗 | 同机控制窗发命令并看状态。其他窗口不能自行生成或替换结果 |
| 已公布结果、领奖资格、核销与异常记录 | 活动服务依据展示窗发布的有效快照写入 | 后台对账、手机查个人结果、核销员确认 |
| 演示与彩排 | 相应窗口的内存 | 不写正式场次、不触发消息和领奖。关闭即失效 |

现有服务器不保存复算所需的全部进度。首版继续通过活动配置和验证文件恢复。服务端的结果副本只支持对账与领奖，不能直接推导丢失的抽奖状态。

## 2. 页面路由与兼容

联机站点使用同一 HTTPS 源。以下 `:id` 表示内部活动标识，`:code` 表示可轮换的公开入口码。身份凭证不得复用公开入口码。

| 目标路径 | 用途 | 旧地址的处理 |
| --- | --- | --- |
| `/` | 原本机抽奖、文件导入、离线使用 | 保留，不能因签到服务关闭而白屏 |
| `/admin`、`/admin/events/:id/:section` | 登录、活动列表、工作台、人员、签到、奖项、外观、设备、结果、日志 | `?meet=admin` 跳活动列表，只有一场时可直达该场 |
| `/screen`、`/screen/:id` | 配对、签到墙、转场、舞台和结果展示 | `?meet=wall` 按已授权活动解析。多场未选时提示选择。旧 `?meet=draw&id=…` 只允许访问对应活动 |
| `/screen/:id?mode=control&session=…` | 现有同源配对控制窗 | 兼容 `?mode=control`。活动和会话必须同时匹配 |
| `/screen/:id?mode=rehearsal`、`/screen/demo` | 独立彩排、模拟入场 | 保留根路径的独立彩排与 `?meet=wall&demo=1`，优先解析演示标志 |
| `/h5`、`/h5/:code` | 未带入口码时引导扫码，带码时签到或查本人结果 | `?meet=join&id=…` 通过旧 ID 映射本场，旧纸质码在迁移宽限期内有效 |
| `/h5/redeem#凭证` | 工作人员核销 | 优先于动态 `:code` 匹配。保留旧 `?meet=redeem#…` 的片段，前端读取后以 POST 提交，避免写入服务器访问日志 |

### 前端落点

- 在 [entry.ts](../src/entry.ts) 先解析入口与活动，再动态加载对应模块。将 [Portal.tsx](../src/meeting/Portal.tsx) 拆成后台、手机和展示模块，抽离二维码、登录、错误提示和请求状态。嘉宾页与后台不得加载抽奖单例。
- 保留 [App.tsx](../src/App.tsx) 的控制窗和本机入口。联机展示窗先解析活动、绑定、存储作用域和只读快照，再初始化 [main.tsx](../src/main.tsx)。现有抽奖单例在模块导入时就读存档，不能等组件挂载才决定场次。
- [vite.config.ts](../vite.config.ts) 当前使用相对资源基址。联机构建使用站点根基址，保留原静态构建基址和 GitHub Pages 发布行为。服务端仅对已知页面的 HTML 导航回退到联机入口。不存在的静态文件与 API 返回明确的 404，不得返回 HTML 冒充 JSON。
- 更新生成链接的函数、二维码、控制窗、演示和返回正式舞台的跳转。刷新和粘贴深层链接均应落在同一活动。服务工作线程只缓存应用壳和公开静态资源。登录、名单、票据、头像接口、导出和核销请求不得进入通用缓存。

## 3. 活动与数据版本

```text
草稿 draft → 开放 open → 已锁定 locked → 抽奖中 live → 已结束 finished → 已归档 archived
```

| 变更 | 前置检查 | 提交后的副作用 |
| --- | --- | --- |
| 草稿 → 开放 | 负责人有权限、活动名有效、已选名单来源、已配置至少一个奖项 | 发布入口码。扫码模式允许签到。导入模式进入人工核对页，不开放自助追加 |
| 开放 → 已锁定 | 活动版本与名单版本相符、有效人数大于零、无未决冲突、总名额不超有效人数 | 同一事务生成不可变快照，关闭新登记。已签到者仍可查本人结果 |
| 已锁定 → 抽奖中 | 正式设备完成加载、校验、绑定并获得开抽回执 | 开放主持命令。进入待机，实际开奖仍需开始并停止 |
| 抽奖中 → 已结束 | 结果全部确认、无进行中更正、无未对账回执，未抽完需记录原因 | 禁止新轮次和改奖，可继续核销。未领奖按活动宽限期管理 |
| 已结束 → 已归档 | 领取期结束或负责人确认剩余处理结果，已完成导出与备份 | 关闭写入与新核销。按保留策略关闭访客查询，后台只读 |

- 活动状态只描述业务里程碑。动画与按钮状态继续只读 [lottery-status.ts](../src/views/lottery/core/lottery-status.ts) 的 `phase`。不增设第二套“抽奖中”布尔开关。
- `eventVersion` 保护规则和状态编辑，`rosterVersion` 保护影响入池的名单变更，`appearanceVersion` 单独发布主题与素材，`wallCursor` 标记展示事件。仅审核祝福不应阻断锁定。
- `snapshotId` 指向冻结的名单和规则，`runId` 标识一次正式抽奖，`deviceEpoch` 区分设备接管前后，`revision` 保留现有本机进度版本语义。跨场或跨运行实例禁止直接比较版本号。
- 锁定后禁止原地修改名单、规则或补签。尚未抽取时如确需更正，首版复制为新活动并重新核对、锁定与公布。已有中奖记录后只能执行有记录的作废、撤销、补抽或结束操作。临时加奖另建关联活动并明确资格，避免改变原验证上下文。

## 4. 业务表和约束

下表为拟建 MySQL 逻辑模型。旧 SQLite 的 `event`、`guest` 只作为迁移来源与回退备份，禁止新旧服务同时接单。内部 ID 由服务端生成，时间统一用 UTC。每次查询先限定活动范围，跨表关联使用带 `event_id` 的外键或等效校验。

| 表 | 关键字段 | 不变量 |
| --- | --- | --- |
| `events` | id、title、mode、status、next_lucky_no、event_version、roster_version、appearance_version、claim_until、created_at | 每场独立，空草稿才可删除。关联的入口码单独管理 |
| `event_links` | event_id、code、purpose、expires_at、revoked_at | 公开码唯一。旧码可转为只允许原凭证查询 |
| `accounts / event_roles / sessions` | account_id、event_id、role、session_digest、expires_at、revoked_at | 活动授权可独立撤销。系统管理与活动权限分离 |
| `participants` | id、event_id、lucky_no、name、employee_id、department、source、avatar_id、eligible、excluded_reason、created_at | 同场幸运号唯一且不复用。空工号归一为 NULL，非空工号同场唯一。重名允许 |
| `identities / guest_sessions` | participant_id、provider、subject_ref、event_id、ticket_digest、expires_at | 只在有可信渠道身份时约束同场同渠道身份唯一。一个浏览器可以保留不同活动的个人票 |
| `wishes / wall_changes` | event_id、participant_id、text、review_status、reviewer、cursor、kind | 祝福先审后发。墙面变化按场次递增，支持修改与撤下，增量只返回可展示字段 |
| `prizes` | id、event_id、name、quantity、per_draw、order_no、asset_id、presentation、scene | 业务 ID 稳定。抽奖引擎使用独立的奖项 ID 映射。已锁定规则只读 |
| `assets / appearances` | event_id、asset_id、kind、storage_key、size、version、theme、scene_preferences | 受控目录保存媒体，数据库保存相对标识和元数据。未发布的素材不可对外访问 |
| `snapshots / snapshot_members / snapshot_prizes` | snapshot_id、event_id、position、participant_id、card_id、prize_id、engine_prize_id、规则副本 | 同一快照中的位置、人员 ID、卡片 ID 分别唯一。按资格过滤后沿用原始顺序。保留幸运号和显示快照 |
| `devices / runs` | device_id、event_id、scope、run_id、snapshot_id、device_epoch、binding、accepted_revision、last_seen | 每场一个可发布正式结果的运行实例。绑定后不可换名单，接管须增加设备代次 |
| `publications / awards` | run_id、revision、operation_id、award_id、participant_id、prize_id、draw_index、state | 同一运行版本的重复提交须内容一致。首版同场每人最多一条有效中奖。历史作废记录保留 |
| `claims / corrections` | award_id、code_digest、state、redeemed_by、redeemed_at、request_id、reason | 一条中奖最多一条成功核销。作废中的奖品冻结兑奖，已领奖不能作废 |
| `audit_log / requests` | event_id、actor、action、object_id、request_id、result、occurred_at | 关键业务写入与审计同事务。幂等记录按活动、操作主体、请求标识隔离，不记录原始口令、票码、种子 |

### 不能再用卡片下标发奖

1. 签到成功时分配内部 `participantId` 和外显 `luckyNo`。显示名按现有习惯拼接姓名和幸运号。导入名单按原始行序分配，同一文件的重复确认复用原导入批次。
2. 锁定事务按原始登记顺序过滤无资格人员，冻结 `position → participantId → luckyNo`。搜索、后台排序、头像球的深度排序都不能改名单顺序。
3. 展示窗用原有 [卡片构建器](../src/views/lottery/core/lottery-config-users.ts) 生成卡片。服务端和客户端共享纯函数分配卡片与奖项 ID，绑定前逐项校验映射。禁止通过姓名、奖名或 `index + 1` 回推身份。
4. 发布结果时提交 `participantId` 与 `prizeId`。服务端验证属于同一冻结快照、名额合法、无重复赢家。首次中奖生成稳定 `awardId`，重放或相同版本重试不会发第二张码。
5. 例中有效位置 1、2、3 对应幸运号 0001、0003、0004。位置 2 的中奖只归属原 0003。保留原始姓名、幸运号和原始工号供授权导出，空工号不能填入幸运号。

## 5. HTTP 接口草案

公共前缀为 `/api/v1`。以下表内 `E` 代表 `/events/:id`，`R` 代表 `/events/:id/runs/:runId`。所有活动路径校验会话和角色。列表采用 `cursor + limit` 翻页并返回 `nextCursor`。写请求携带 `requestId`，服务端仅对同主体、同操作、同请求体返回原回执，复用标识却更换内容返回冲突。

| 方法与相对路径 | 主体 | 主要输入与响应 |
| --- | --- | --- |
| POST `/sessions`、GET/DELETE `/sessions/current` | 工作人员 | 登录、读当前权限、退出。管理员与核销员权限独立 |
| GET/POST `/accounts`、PATCH `/accounts/:userId`、PUT `E/roles/:userId` | 系统管理员 | 账号启停、按活动分配角色、撤销旧会话 |
| GET/POST `/events`、GET/PATCH/DELETE `E`、POST `E/copy` | 负责人 | 活动列表、详情、版本化编辑、删除空草稿、复制。返回活动 ID 与版本 |
| GET `E/summary`、GET `E/audit` | 授权工作人员 | 指标、趋势、最后回执、可见范围内的审计记录 |
| POST `E/open`、POST `E/links/rotate` | 负责人 | 开放及换码。新码与旧码状态分别返回 |
| GET/POST `E/participants`、PATCH `E/participants/:pid` | 运营 | 查询、手工补录、纠正、排除与恢复。返回新的名单版本 |
| POST `E/imports/preview`、POST `E/imports/:batchId/confirm` | 运营 | 解析先复用原导入器，服务端重新校验结构化行。预览错误行、重复项、预计变化数，确认时校验批次与版本 |
| GET/PUT `E/prizes`、GET/PUT `E/appearance`、POST `E/assets` | 负责人 | 奖项有序列表、外观和上传。上传返回资产 ID，发布前核对引用和格式 |
| GET `E/wishes`、PATCH `E/wishes/:wid` | 运营 | 待审、通过、拒绝与撤下。批准或撤下时写展示事件 |
| GET `E/preflight`、POST `E/lock` | 负责人 | 查看阻断项、人数、奖项数量、版本，确认后返回冻结快照 ID |
| POST `/devices/pairings`、POST `E/devices/approve`、POST `E/devices/:deviceId/revoke` | 设备、负责人 | 展示一次性配对码、确认设备、撤销。设备端用私有配对凭证查询绑定结果 |
| GET `/devices/pairings/:pairingId`、POST `E/devices/heartbeat` | 配对设备 | 返回授权状态、最后载入的版本、连接健康度，设备会话只授予指定活动范围 |
| GET `E/wall?after=…`、GET `E/snapshots/:sid` | 授权展示窗 | 签到墙公开投影字段及审核后弹幕。正式设备另取有序快照、奖项和资产清单 |
| POST `E/runs`、POST `R/takeover` | 正式设备、负责人 | 绑定已核对快照、设备和承诺。返回运行 ID 与设备代次。接管需负责人复核 |
| PUT `R/results/:revision`、GET `R/receipt` | 正式设备 | 发布已揭晓的有效结果，返回已接收版本和获奖记录映射。网络超时先查回执 |
| POST `R/corrections`、POST `R/corrections/:cid/commit`、POST `R/corrections/:cid/cancel` | 主持人、正式设备 | 冻结目标奖品、提交更正后的快照或在尚未本地执行时取消 |
| GET `E/awards`、GET `E/exports/:kind` | 负责人或获授权账号 | 筛选中奖、未领取、已领取、作废。导出按业务列授权并记审计 |
| POST `E/finish`、POST `E/archive` | 负责人 | 对账后结束，核销期结束后归档 |
| GET `/public/:code`、POST `/public/:code/checkins` | 嘉宾 | 活动公开字段、表单规则、本人状态。提交姓名及选填信息，设置个人会话并返回幸运号 |
| GET `/public/:code/me` | 有本场凭证的嘉宾 | 本人签到状态、奖项、领奖状态和可用票码，不接受任意人员 ID |
| POST `/claims/inspect`、POST `/claims/confirm` | 核销员 | 码在请求体内。先返回有限的核对信息，再按单次请求确认发放 |
| POST `E/claims/lookup`、POST `E/claims/manual` | 导入模式下的授权发奖人员 | 按本场幸运号查单条待领记录，人工核对后提交中奖 ID、核实方式和请求标识，复用同一核销事务。禁止由嘉宾直接访问 |

### 三个开发联调样例

以下字段取示意值。接口格式使用 JSON，成功状态按 HTTP 语义返回，失败统一返回 `{code, message, requestId, details?}`。

**锁定名单**　`POST /api/v1/events/e01/lock`

```json
{
  "requestId": "lock-42",
  "eventVersion": 8,
  "rosterVersion": 17,
  "expectedEligibleCount": 3
}
```

```json
{
  "status": "locked",
  "eventVersion": 9,
  "snapshotId": "s01",
  "eligibleCount": 3,
  "excludedCount": 1,
  "prizeCount": 3
}
```

锁定与最后一笔签到在同一写事务序列中执行。先完成的签到使预检版本过期，后完成的签到收到已截止提示。事务内重新计算资格、冲突、奖品数量和场次状态。

**发布一次有效中奖**　`PUT /api/v1/events/e01/runs/r01/results/12`

```json
{
  "requestId": "publication-r01-12",
  "snapshotId": "s01",
  "deviceEpoch": 1,
  "baseAcceptedRevision": 9,
  "winners": [
    { "participantId": "p03", "prizeId": "prize-lucky", "drawIndex": 1 }
  ]
}
```

```json
{
  "acceptedRevision": 12,
  "awards": [
    { "participantId": "p03", "prizeId": "prize-lucky", "awardId": "a01", "state": "issued" }
  ]
}
```

这里 `winners` 是全部当前有效结果。版本可跳号，因为本机保存还包含其他状态。普通发布只能追加，漏项、替换、复用旧代次或已核销结果变化都返回冲突。合法的减少通过更正事务处理。普通回执不含个人领奖凭证。

**核销并发冲突**　`POST /api/v1/claims/confirm` 提交 `requestId`、`eventId`、`awardId` 和个人码。两台设备用不同请求标识确认同一奖品时，一次写入成功，另一次返回 HTTP 409。

```json
{
  "code": "ALREADY_REDEEMED",
  "message": "奖品已核销，请勿重复发放",
  "requestId": "claim-2",
  "details": { "awardId": "a01", "redeemedAt": "2026-12-29T11:28:12Z" }
}
```

| HTTP 与业务码 | 客户端动作 |
| --- | --- |
| 400 / 422 `INVALID_INPUT` | 指向字段或导入行号，保留输入 |
| 401 `SESSION_EXPIRED`、403 `SCOPE_DENIED` | 工作人员重新登录或重新配对，隔离其他场次信息 |
| 409 `ROSTER_CHANGED`、`CHECKIN_CLOSED`、`DUPLICATE_EMPLOYEE` | 重取预检，或提示已截止、请在原设备查看。拒绝泄露工号对应姓名 |
| 409 `STALE_DEVICE`、`RESULT_CONFLICT`、`CLAIM_HELD` | 暂停相应写入，不盲重试，核对展示窗、版本或更正状态 |
| 410 `CODE_REVOKED` | 明确旧码已失效，提示从原入口刷新或联系工作人员 |
| 429 / 503、连接超时 | 展示等待与重试状态。遵守服务端等待时间，逐渐延长间隔并加入抖动，重复提交沿用原请求 ID |

## 6. 一致性与断网设计

### 正式抽奖与多窗口

- 联机存储按 `eventId + runId` 划分，配置准备阶段先按 `eventId + snapshotId` 暂存，绑定后指向已确认的快照。原根路径沿用旧键。进度写入仍统一经 `writeProgress()` 或 `setLocalStorage()`，不新增另一份抽奖流水。图库、音乐、拒绝恢复备份、通道名、清理与重置也必须限定本场。
- 首次抽取前取得服务端正式设备回执。已有本机存档先校验快照、配置指纹、承诺和版本，禁止自动覆盖。控制窗和热键统一经 `dispatchLotteryCommand`。作废和撤销也要接入同一命令入口，保持原有业务函数与验证兼容。
- 大屏停止时先锁阶段、抽取并保存。只有本地保存成功且已揭晓的轮次可以发布。若在保存后、揭晓前崩溃，恢复后提示主持人继续揭晓已保存结果。维护单独的揭晓确认标记，只保存运行 ID 和版本，不复制种子、名单或随机流水。
- 断网前已完成绑定并通过缓存检查的展示窗可继续新增开奖。本地更新时记录待发布版本，重连先查服务端回执，按同一快照重建缺失的有效结果。若快照、设备或版本冲突，停止自动同步并要求负责人对账。及时显示“本机已保存，手机待同步”。
- 展示设备断网期间不执行更正或自动换机接管。核销端可以继续在线领取已发布奖品。服务器无法仅凭心跳断定旧电脑已经停止，换机前须线下确认原设备停止，导入活动配置和验证文件并复算、对账，再增加设备代次。未经确认的两份离线结果不能自动合并。
- 若本机写入失败，保留已揭晓内容，提示立即导出和排障，阻止下一轮、领奖发布和作废。恢复时先核对最终成功版本。不得因持久化失败自动重抽。

### 作废、撤销与核销的互斥

核销核对服务器已提交的单笔奖品。设备心跳和活动待同步标志仅用于展示、同步和结束前对账，不决定某笔奖品能否领取。扫码查验和确认发放时分别核对活动状态、领取期限、暂停标志和该奖品状态。未发布的结果没有可领取记录，冻结、作废、已领取的奖品禁止发放。确认发放时须持有活动和奖品行锁，同一成功请求重试返回原回执。

1. 主持人在线申请更正，提交目标轮次、中奖记录、是否退回奖池、原因和服务器回执版本。服务端事务检查所有目标未领取，整轮任一已领就拒绝整轮撤销。
2. 事务将相关奖品标记为 `held`，返回更正 ID。此后扫描不能发放。若之前核销先提交成功，更正申请失败，本机也不变更。
3. 展示窗确认仍处于可操作阶段，经统一命令执行并保存，撤销不回退随机状态。成功后提交更正 ID 和新有效结果，服务端使旧码失效，写入审计。补抽产生新记录与新码。
4. 若已落盘但提交超时，保留冻结，重连查询状态并用原请求重试。仅确认本机尚未执行时才取消冻结，不能靠超时直接恢复旧码。核销与作废同时发生时始终以服务端事务顺序为准。

### 同步方式与发布边界

- 首版采用签到墙约 1.5 秒增量拉取、后台汇总约 3 秒、手机前台约 3 秒，手机转后台暂停，恢复时立即刷新。无变更只传版本。媒体通过受控引用按需获取，首次大名单按游标分页。弹幕撤下和人员排除走变更事件，游标过期则重载完整投影，禁止重播历史欢迎动画。
- 公网入口同源 HTTPS，服务进程仅监听回环地址。会话按用途分离，使用受限 Cookie，校验写入来源、请求体、角色、活动、设备与资源归属。二维码中的活动码只用于定位入口。个人票和核销码使用随机凭证，服务端存摘要，原客户端丢失时经授权重新签发并撤销旧码。个人页刷新可使用仍有效的本机票码，或由服务端按个人会话换发短期展示码。
- 媒体限制体积、类型和像素，重新编码后使用随机对象名，上传内容不能作为脚本执行。姓名与祝福仅作为文本渲染。导出单元格调用 `escapeCsvCell`。日志不记录原始票码、口令、完整个人信息与抽奖种子。
- 这套模型信任指定的正式展示设备。服务端核对快照、资格、名额和版本，但不能凭结果摘要证明本机每一次抽取。保留已有公证卡、验证文件与事后复算流程，见[公平验证规格](fairness-and-verification.md)。

### 关键联调顺序

```mermaid
sequenceDiagram
    participant A as 运营后台
    participant S as 活动服务
    participant D as 正式展示窗
    participant M as 嘉宾手机
    participant C as 核销员
    M->>S: 提交签到和请求标识
    S-->>M: 签到凭证和幸运号
    D->>S: 拉取签到变化
    S-->>D: 已审核的展示内容
    A->>S: 携带名单版本和有效人数锁定
    alt 名单发生变化
        S-->>A: 返回冲突，重新核对
    else 锁定成功
        S-->>A: 返回冻结快照编号
        D->>S: 读取快照并确认正式设备
        S-->>D: 返回运行编号和设备代次
        D->>D: 主持人停止，保存本轮并揭晓
        D->>S: 发布有效结果
        S-->>D: 返回已确认版本
        M->>S: 查询本人结果
        S-->>M: 返回奖项和领奖凭证
        C->>S: 扫码查验后确认发放
        S-->>C: 核销成功或已领取
    end
```
