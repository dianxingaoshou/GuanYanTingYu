# 缓一步 · 独立情绪调节助手

> 这里保留上游独立项目的说明。观颜听语的启动、C2 接口、个人档案、DeepSeek 和演示授权见[集成版说明](../README.md)。集成版的小观对话无需安装 SoulChat、Ollama 或独立的语音包。

[活动选择与执行详图（高清 PNG）](reports/regulation-activity-routing.png) · [可编辑 SVG](reports/regulation-activity-routing.svg)

[技术流程图：判断依据、模型分工与执行（PNG）](reports/regulation-technical-flow.png) · [技术图矢量版](reports/regulation-technical-flow.svg) · [用户操作流程图](reports/regulation-flow.png)

## SoulChat 2.0 陪聊实验

默认仍使用原有模型。运行新版源码的 `start.cmd`，在「连接与隐私」允许云端处理，重新打开「一起聊一聊」，可按本次会话勾选 SoulChat。开启后原模型仍判断用户要聊天还是要执行活动；仅在活动选择前的陪聊或澄清轮次，才把当前情境、近期发言和本轮文字交给专用模型生成可朗读的回复。音乐等操作和语音音色沿用原流程。消息旁显示实际来源。未配置服务、超时或回复无效时，显示默认流程或回退标记。

本项目开发机已部署本机服务。重启电脑后依次运行 `start-soulchat.cmd`、`start-gateway.cmd` 和 `start.cmd`，保持前两个窗口打开。网关使用 `SOULCHAT_BASE_URL=http://127.0.0.1:8001/v1`。SoulChat 在本机生成陪聊文字，意图判断仍会调用配置的云端主模型。换机时需另备模型与推理引擎。兼容 Vulkan 的 Windows x64 电脑可复制本机的 `.local/soulchat-deploy/engine/` 和同级 `SoulChat2.0-Qwen2-7B-Q4_K_M.gguf` 到相同相对位置，配置新电脑自己的网关。权重和密钥留在本机。指定的虚构测试对话已按团队要求归档到仓库。开发机使用作者权重和 llama.cpp b6500 生成 Q4_K_M，启动脚本限制在本机监听并关闭推理日志。其他部署方式可按[作者部署说明](https://github.com/scutcyr/SoulChat2.0)下载 `YIRONGCHEN/SoulChat2.0-Qwen2-7B` 权重，启动兼容 chat completions 的服务，将服务名设为 `SoulChat2.0-Qwen2-7B`。网关的 `.env` 中填写 `SOULCHAT_BASE_URL`（含 `/v1`）、`SOULCHAT_MODEL` 和该服务单独的 `SOULCHAT_API_KEY`，再重启网关。本机可用回环 HTTP 地址，远程服务使用 HTTPS。保留原有 `MODEL_*` 配置。桌面无需下载权重。当前实验采用本项目的日常支持提示，作者将模型定位于科研使用。原 0.10.1 便携程序需要用新版源码启动或重新打包才能看见实验选项。

两套服务可用后，在仓库目录运行 `node --env-file=.env tools/compare-soulchat.mjs`。工具用健身两难、纠正误解和只想倾诉三组相同的虚构台词分别走完两条对话，随机交换每组 A/B 顺序。先看输出目录里的 `pairs.json` 并独立评分：贴合当前顾虑、是否擅自猜测、是否愿意继续说。允许平局。评分后查看 `key.json` 对照模型与网关处理前的草稿。任一实验轮未取得专用模型的有效回复，整次不出盲评表。结果留在本机 `.local` 目录。2026-12-03 在开发机已生成三组真实双轮对照，六轮实验回复全部来自 SoulChat；哪组更自然仍待人工盲评。

**云端陪聊更新（2026-11-29）**　网关新增按上下文选择的中文安慰策略，覆盖两难、自责、失落、被忽视和只想倾诉等情况。已有 0.10.1 桌面端可直接连接更新后的网关。[资料来源、筛选量与测试](reports/support-materials.md)

Electron 桌面应用与 Node.js 规划网关。应用提供声音休息、简短语音引导、任务拆解陪练，以及独立的「整理一下这件事」工作台，支持即时与稍后复测。可选导入检测观察作为本次活动的背景。

**当前进度（0.10.1，2026-11-29 同步）**　口语点播、停播和复测中切换活动已完成。11 月 28 日使用打包程序复验了 22 个情景，61 轮操作断言全部通过。[逐轮复验报告](reports/0.10.1-dialogue-acceptance.txt)

### 队友复跑 61 轮桌面验收

在 Windows 桌面会话中检出本仓库，安装 Node.js 24，在仓库根目录运行 `npm ci`。脚本启动 Electron 桌面和临时本机网关，每个情境使用独立测试用户目录。

- `npm run test:acceptance` 默认运行 51 轮：离线 36、模拟网关 9、停播复核 6。无需模型密钥。
- 完整 61 轮：按 `.env.example` 配置自己的 DeepSeek 服务（`MODEL_API_KEY`、`MODEL_NAME`、`MODEL_BASE_URL`），运行 `npm run test:acceptance -- all`。新增的 10 轮联网桌面操作中，实际请求模型的回合会产生 API 用量。也可以用 `-- live` 单独复验这 10 轮。
- 默认验收当前源码。核对 Windows 解包版时，先运行 `npm run package:win -- --dir`，再在 PowerShell 设置 `$env:STUDIO_TEST_EXE=(Resolve-Path 'dist/win-unpacked/缓一步.exe').Path`，运行同一条验收命令。

每次生成独立的 `.local/desktop-acceptance/run-*/report.json`，终端会打印路径。报告记录代码版本、验收目标、各轮输入、预期、实测音轨与活动状态、计时器和模型调用次数。播放检查要求媒体处于播放状态、播放时间已推进、音量大于零，且曲目与预期相符。关声检查还要求媒体停止、休息活动继续且倒计时有下降。如有断言未通过，命令返回非零状态；运行中断时可查看已完成情境的记录。

队友接手请看[项目交接与论文导读](HANDOFF.md)，其中包含可演示情景、换机启动步骤、当前验收范围和历史基线。

## 快速开始

需要 Node.js 24 LTS。开发运行：

```powershell
npm ci
npm start
```

也可以双击 `start.cmd`。当前 Windows 便携程序名为 `缓一步 0.10.3.exe`。未启用云端时，可以通过文字指令体验对话，以及使用固定活动流程和整理工作台。

### 用对话开始调节

如果说「音乐没问题，是公式让我分心」，助手会继续听你说公式。出现音乐调整选项时，也可以按刚才听到的顺序回答「那就第二个吧」。换曲、手动调音量或转入下一轮后，旧选项失效。

播放音乐时，如果你提到曲子让你分心，助手会问一次是否调轻、关掉或保持原样。提问本身不改变曲目和音量。可以回复「别关，小声点就好」「先关了，我想安静看会儿」，也可以继续说当前的困扰。只回「嗯」时保持原样。明确的播控仍直接执行；已经表示只想倾诉时，助手会继续听。常见表达在本机识别，开启云端后规划模型也可根据上下文提出澄清，最终操作由桌面执行。

在「本次调节」点「用模拟检测摘要体验」，试听开场并在输入框回复。可以依次输入「任务拆解」「我完成了这一步」「我想先听点欢快的」「关音乐」「继续刚才的任务」。也可输入「注意力练习」「再说一遍」「跳过这一步」「结束并复测」。停在活动中的任务可通过「继续刚才的任务」恢复原卡片和计时。说「停一下」立即停止当次活动，云端回复即便迟到也不会再执行。

用户可以在聊天里明确换题。例如「报告先不管了，我觉得健身很累，但又很看重它」。报告任务会暂停，接下来围绕健身聊。「我只想说说，先别给建议」会切到倾听；说「帮我想个办法」时会重新允许建议。普通聊天不要求打分。要恢复报告，可以说「回到刚才的实验报告」。

「开始对话」用于没有模拟摘要的情境。打开云端处理权限并启动规划网关后，可以用更自由的表达。应用把本次情境、最多六条近期对话和当前活动步骤交给网关理解，完整聊天列表留在本次桌面内存。说「来点音乐听一听」会直接播放本地舒缓钢琴，说「放首欢快的」可指定风格。如果是助手先提议播放，回复「可以啊，就听这个吧」即开始。说「把音乐关了吧」会停止音乐并继续休息计时。复测时也可以直接点播，已经回答的分数会保留。开始任何活动时都可以留空活动前自评。复测依次回答当前困扰分数、帮助程度和活动目标，稍后复测仍可在记录页使用。

默认朗读助手回复。开场、常用提问和固定感官练习使用随应用附带的 Serena 音频。临时回复和改写的引导共用「连接与隐私 → 动态语音来源」的设置，关闭朗读后可继续看字幕。

模拟摘要由桌面内置，用户回复全部使用文字输入。真实检测流和上游的语音转写留待两端接入。

### 在另一台 Windows 电脑使用 Serena

复制桌面便携版和 `dist/Serena-Voice-Windows-x64.zip`。解压整个语音包，双击 `Start-Serena.cmd`，看到监听 `127.0.0.1:8801` 后保持窗口运行。在桌面选择「本机 Serena · 温柔女声」，保存后点「试听动态语音」。语音设置会在应用重启后保留。语音包适用于支持 AVX2 的 Windows x64，约 2.4 GB。动态语音在本机合成，启动语音包无需 Node.js 或密钥。

如团队共用配置了 `TTS_*` 的规划网关，请在桌面选择「共享网关音色」，配置网关地址并允许云端处理。语音服务不可用时，界面会提示切换到了 Windows 中文语音。内置配音可直接播放。

维护者可用 `./voice-kit/build.ps1` 从已校验的 CrispASR Windows CPU ZIP、Qwen3‑TTS 模型及解码器构建语音包。模型及运行时文件通过产物交接。使用步骤和来源见 [语音包说明](voice-kit/README.md)。

暂时拿不定主意时，可以点「我还不确定」。回答一个关于当前需求的问题后，桌面会建议一种现有活动。你可以采用或暂不选择，确认计划后再开始。

## 使用云端规划

1. 将 `.env.example` 复制为 `.env`，在自己电脑的编辑器中填写 `MODEL_API_KEY`、`MODEL_BASE_URL`、`MODEL_NAME`。不要将密钥发送到聊天或提交到 Git。
2. 在项目目录执行 `npm run gateway`。本机联调默认监听 `127.0.0.1:8787`。
3. 桌面“连接与隐私”填写网关地址，勾选允许云端处理并保存。
4. 填写当前情境、选择时间（自评选填），生成计划。计划通过校验后显示“云端 AI 计划”。

DeepSeek 当前配置使用 `MODEL_NAME=deepseek-flash`。网关对官方 DeepSeek 地址显式发送 `thinking.type=disabled`，用于短计划与偏好候选；其他兼容供应商不附加此参数。可双击 `start-gateway.cmd` 启动本机网关，保持窗口运行，再打开桌面应用。

网关使用兼容 Chat Completions 的接口：`POST {MODEL_BASE_URL}/chat/completions`，支持 `response_format: {type: "json_object"}`。默认按 [DeepSeek 官方接口](https://api-docs.deepseek.com/api/create-chat-completion) 配置。其他服务需要核对兼容性，`MODEL_BASE_URL` 如需要 `/v1`，应包含该路径。

部署到自己的云服务器时运行同一网关，设置 `HOST=0.0.0.0` 与至少 24 字符的 `GATEWAY_TOKEN`，并通过 HTTPS 反向代理提供访问。桌面保存网关访问令牌时使用 Windows 系统加密；供应商密钥仅留在服务端。未部署公网服务，本仓库不包含任何有效凭据。

## 三种主方案活动与情绪整理工作台

- **任务拆解陪练**：情境、卡点与已尝试内容进入模型；得到具体步骤；支持“太大、已做过、少说一点”、自由反馈、直接编辑任务卡、跳过和本人确认完成。
- **声音休息**：可按听感选舒缓钢琴《Meditation Impromptu 02》、温柔弦乐《Windswept》、欢快弹拨《Carefree》、轻摇律动《Bossa Antigua》或梦幻慢拍《Dream Culture》。五首完整录音均可离线播放，也可选择安静休息。[来源与授权](src/media/CREDITS.md)。确认开始前可以试听 5 秒，也可以提前停止。试听期间活动计时不启动。音乐淡入播放，正式活动中可以调音量、切换或关声。
- **简短语音引导**：同一段可重听，可调整语速或切到文字。三段内置练习使用随包附带的普通话配音。启用云端规划后，还可选择「按本次情境生成引导」。用户改写或模型生成的文本沿用保存的动态语音来源。
- **整理一下这件事**：先分别确认事实和当时的想法，再选择改写、保留原想法或跳过，最后确认一个小行动或直接复测。启用云端后，每个阶段可以主动请求候选，模型只接收该阶段所需内容。从行动卡可以把用户确认的小行动带到任务拆解，开始前仍需确认。

规划网关连接失败时，应用保留输入和当前步骤。可以重试云端、继续当前步骤，或明确选择本次改用本地流程。该选择仅作用于本次活动。停止活动会关闭声音并取消待处理的请求。时间预算结束后由用户决定何时结束。

## 导入检测摘要

在「本次调节」展开「导入检测摘要」，选中 JSON，核对后点击「带入本次记录」或「忽略观察」。应用提取观察时间、声音、画面，以及原结果中的暂缓或分歧信息。活动前自评可以留空。若 v1 摘要包含上游明确给出的 `distressEstimate`，导入时会单列显示 `level`（`low`、`moderate`、`high`）和可选的 `confidence`（0–1），时间沿用摘要的 `start` 和 `end`。仅有分类分数时，困扰程度留空。摘要留在本次记录，不发送给规划网关。姓名、转写、媒体路径、自评分等源文件字段不会进入摘要。

支持三种输入：

- 原检测项目「历史记录 → 导出」的 `schema_version: 1` 会话 JSON。摘要取末 30 秒内各路最近一条可用观察；短会话使用现有时段。质量低或缺失的线索单独标示，原系统标记为模拟的会话显示为演示数据。
- 原检测项目「本地文件检测 → 导出」的 JSON。需要包含 `fusion_intervals`，取最后一个声画区间；原结果只提供综合分数时，不会猜测单路方向。
- 版本为 1 的精简摘要。可直接用 [演示 JSON](examples/detection-observation.demo.json) 试用。字段包括 `kind: regulation-observation`、`schemaVersion`、`source`、`start`、`end`、`audio`、`visual`，以及可选的 `combined` 和 `conflict`。`start/end` 是相对于源记录的秒数；`source` 是 `session`、`file` 或 `demo`；方向值见演示文件及 [观察解析](src/observation.js)。

兼容性依据是 [原检测项目的公开提交](https://github.com/dianxingaoshou/emotion-assistant/tree/8b434246ead9195a6791b426c74558dee2923562) 中的两种导出结构。两端通过用户选取本地 JSON 对接。

## 记录、复测与偏好

默认不开启云端和持久化。允许本地保存后，记录保存在 Electron `userData/studio.json`，使用临时文件加原子重命名；磁盘保存失败保留内存并提供重试。

- 即时自评、帮助程度、跳过后测和中止分别保存。
- 30 分钟后复测作为应用内待办，重启保留；提交更新原活动，不新增一次体验。
- 本次目标随活动保存，即时和稍后都有对应的选填问题。例如任务拆解会分别询问是否更容易开始、后来是否真的开始。未填的答案保持空白，旧记录继续按原有方式显示和复测。
- 任务计划调整后，保留已完成、已跳过的步骤，只更新当前及之后的内容。活动仍可随时停止或切换，手动关声后继续休息。
- 偏好可以由用户直接输入，也可以请 AI 整理为候选。确认时选择适用情境，例如写报告或调试。只有活动与情境同时匹配的已确认偏好才供模型参考，每次最多三条。可以查看、改范围、取消确认或删除，旧记录补充情境后可重新用于规划。自动匹配有歧义时可以手选，也可停用本次匹配。
- 删除活动会删除关联偏好；导出不含访问令牌。
- 关闭本地保存会清空磁盘活动和偏好，但保留本次内存数据以供查看；关闭应用即丢弃。
- 桌面使用单机单档案。检测观察通过用户手选的本地 JSON 导入。实时检测、音视频采集、多人档案和 QQ 接入均在本版范围之外。

## 结构与约束

```text
desktop/         Electron 主进程：隔离网络请求、加密令牌、持久化
src/core.js      活动状态机、版本/命令去重、结构化计划校验
src/app.js       界面与本地执行控制
src/audio.js     离线曲目播放、分段语音与即时停止
gateway/         可独立部署的无状态规划与语音网关
tests/           状态机、HTTP 网关、真实 Electron 端到端测试
```

网关按接口返回活动计划、偏好候选、工作台候选或可选的语音。桌面负责校验、执行和保存活动状态，自评由用户填写。检测摘要通过本地 JSON 接入，用户可采用或忽略，桌面独立运行。

## 验证与构建

```powershell
npm run check
npm test
npm run test:desktop
npm run package:win
```

配置好 `.env` 后可手动执行 `npm run test:live`。使用虚构情境验证计划、反馈修订、偏好、感官引导和工作台三个阶段，共约 7 次模型调用。该测试会产生服务商 API 用量，不在默认测试或 CI 中运行。报告保存在被 Git 忽略的 `.local/live-*/report.json`。

2026-11-28 的 DeepSeek Flash 联调覆盖 7 次真实调用，包括任务计划、按反馈缩小步骤、偏好候选、简短引导和工作台三个阶段。另测的「只想安静」由本地休息卡处理。云端语音合成和真人使用效果仍待验证。

单元与 HTTP 测试覆盖停止、进度、上游错误、权限和情境匹配。隔离的桌面测试还覆盖断网后的重试与本地切换、试听、语音回放及迟到语音、偏好确认与撤回。真实云端 TTS 要另外配置和验证。使用体验可通过目标复测和自愿试用评估。

GitHub Actions 运行检查、测试并构建 Windows 便携包。开发依赖包含 Electron 及其打包工具；本项目没有运行时 npm 依赖。

## 当前版本边界

0.10.1 支持直接点播和免评分开始活动。原有活动切换、暂停恢复、情绪整理工作台和 Serena 语音包也可使用。本应用定位为日常支持练习。

## 相关论文与设计映射

**主方案：云端规划、本地执行、用户反馈与即时／稍后复测。**

| 论文 | 在本项目中可引用的内容 |
| --- | --- |
| Nahum-Shani et al. (2018), *Just-in-Time Adaptive Interventions (JITAIs) in Mobile Health: Key Components and Design Principles for Ongoing Health Behavior Support*, Annals of Behavioral Medicine. [DOI](https://doi.org/10.1007/s12160-016-9830-8) | 区分决策时点、可选干预、用于调整的信息和短期结果。可用于说明为何在用户确认需求和反馈后才调整活动。 |
| Sui et al. (2026), *TEA-Bench: A Systematic Benchmarking of Tool-enhanced Emotional Support Dialogue Agent*, ACL. [原文与 PDF](https://aclanthology.org/2026.acl-long.2152/) | 工具增强情绪支持的过程评估。可借鉴其思路检查是否选对动作、工具是否执行，以及助手是否准确报告执行结果。 |
| Amershi et al. (2019), *Guidelines for Human-AI Interaction*, CHI. [DOI](https://doi.org/10.1145/3290605.3300233) | 说明能力边界、提供纠正和退出、支持全局控制。对应即时停止、可忽略观察、模型失败后继续当前步骤。 |
| Adiasto et al. (2022), *Music listening and stress recovery in healthy individuals: A systematic review with meta-analysis of experimental studies*, PLOS ONE. [开放全文](https://doi.org/10.1371/journal.pone.0270031) | 音乐聆听的总效应在该分析中未达统计显著。将其用于讨论个体差异和测试必要性，各曲目的体验仍需由用户反馈评估。 |
| Gollwitzer & Sheeran (2006), *Implementation Intentions and Goal Achievement: A Meta-Analysis of Effects and Processes*, Advances in Experimental Social Psychology. [作者机构记录](https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes) | 可作为行动卡具体化的理论参考，例如把「开始写报告」细化为在某个时点打开一张结果图并写一句观察。本文研究的是实施意图。 |
| Yu et al. (2020), *CH-SIMS: A Chinese Multimodal Sentiment Analysis Dataset with Fine-grained Annotation of Modality*, ACL. [原文与 PDF](https://aclanthology.org/2020.acl-main.343/) | 检测侧背景。分别标注文字、声音与画面，支持报告中解释为什么应保留单路来源及分歧。 |

**首选备用方案：情绪整理工作台。**

| 论文 | 在本项目中可引用的内容 |
| --- | --- |
| Sharma et al. (2024), *Facilitating Self-Guided Mental Health Interventions Through Human-Language Model Interaction: A Case Study of Cognitive Restructuring*, CHI. [DOI](https://doi.org/10.1145/3613904.3642761) · [开放全文](https://arxiv.org/abs/2310.15461) | 最贴近工作台设计。可借鉴分阶段自助整理、允许采用模型候选或自己写，以及在使用后收集用户自评。 |
| Sharma et al. (2023), *Cognitive Reframing of Negative Thoughts through Human-Language Model Interaction*, ACL. [原文与 PDF](https://aclanthology.org/2023.acl-long.555/) | 可用于设计候选表达的人工检查标准，例如是否贴合具体情境、容易理解、尊重用户原有体验。 |
| Xiao et al. (2024), *HealMe: Harnessing Cognitive Reframing in Large Language Models for Psychotherapy*, ACL. [原文与 PDF](https://aclanthology.org/2024.acl-long.93/) | 可借鉴逐步探索其他理解及对重评内容的评估。缓一步保留用户修改、跳过与保留原想法的权利，定位为日常整理。 |

上述论文提供设计依据、可比较的研究问题或检测侧背景。本项目使用原型测试和虚构情境验证功能，真人体验与效果有待独立验证。
