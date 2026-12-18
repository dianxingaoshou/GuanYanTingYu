# 桌面语音包

聊天内容由 DeepSeek 或离线引导生成。本机 Serena 只朗读回复。C2 的音频分析、转写和对话接口相互独立。

## 安装和运行

在「观颜听语」项目根目录使用项目 Python 3.12 环境。先安装锁定依赖中的 requests。关闭运行中的应用后选一种安装方式。

- 运行 `python -m scripts.prepare_serena --gpu vulkan` 安装 Windows x64 加速版和 CPU 后备程序。
- 运行 `python -m scripts.prepare_serena` 只安装 CPU 版。
- 适配 CUDA 13 的 NVIDIA 机器可以另选 `python -m scripts.prepare_serena --gpu cuda13`。
- 如需暂时只使用系统语音，在启动前将环境变量 `GUANYAN_SYSTEM_VOICE` 设为 `1`。

安装脚本校验每个压缩包和模型的 SHA-256，文件保存在 `.runtime/serena`。重新打开「观颜听语」，进入「直接聊聊」，点「自动朗读」旁边的箭头试听「Serena · 温柔陪伴」。本机程序按需启动，优先使用已安装的 Vulkan，其次为 CUDA 13 和 CPU。闲置三分钟、离开调节页或退出应用时会关闭该进程。无需另开命令行窗口。

## 语音和模型来源

- CPU 包、模型版本与校验值取自 [emotion-regulation-studio 的 voice-kit](https://github.com/li-111111/emotion-regulation-studio/tree/main/voice-kit)。GPU 包取自同一版本的 [CrispASR v0.8.55](https://github.com/CrispStrobe/CrispASR/releases/tag/v0.8.55)。各引擎目录包含原始许可证和第三方声明。
- 本机朗读使用 [Qwen3-TTS CustomVoice 1.7B 的 GGUF 权重](https://huggingface.co/cstr/qwen3-tts-1.7b-customvoice-GGUF) 及 [12 Hz tokenizer](https://huggingface.co/cstr/qwen3-tts-tokenizer-12hz-GGUF)。模型的 Apache 2.0 许可见 [LICENSE-APACHE-2.0.txt](LICENSE-APACHE-2.0.txt)。
- `regulation/src/media/voice-example.wav` 为虚构答辩发言，使用内置 Aiden 合成，转换为单声道 16 kHz PCM。未使用真人声纹或任何麦克风录音。答辩短片的回复使用同一次应用实测的 Serena 音频。

## 数据边界

程序使用随机本机端口和独立临时凭据访问语音进程，不将 DeepSeek 密钥传给语音进程。语音合成只接收待朗读文字。最近一句的重听音频仅在聊天页面内存中保留。采集进程每轮重新打开许可的输入设备，C2 读取临时音频并在该次分析结束时清理。未授权云端时仍可在本地使用。

语音输入的最终文字作为一条普通消息发送。可选的 `spoken` 对象包含 `source`（microphone 或 example）、`tone`（偏负向、中性、偏正向之一）与 `conflict`（布尔值）。关闭情绪分享、修改转写、有自报感受或无可用判断时，省略后两项。预览结果不进入聊天请求。之前导入文件和演示片段中的转写不自动发送。
