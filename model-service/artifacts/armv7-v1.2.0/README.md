# 分钟级资源辨识与光伏分离 ARMv7 SDK 1.2.0

本包交付 2026 年 12 月 1 日训练版。在北京时间每个自然分钟结束后，传入总开的 56 项终端电量，即可读取该分钟的光伏出力、光伏运行状态及能源站运行状态。目标平台为 ARMv7 Linux 32 位 hard-float、NEON、glibc 2.23。运行只需本包及目标系统的基础运行库。

## 首次上机

在目标机独立目录解压，进入 SDK 根目录，执行以下命令。

```sh
unzip Algorithm_ARMv7_v1.2.0.zip
cd Algorithm_ARMv7_v1.2.0
sh validation/validate.sh
```

看到 `VALIDATION_PASS` 即为本机文件校验、动态加载和逐分钟参考样例对照通过。验收程序已编译为 ARMv7 可执行文件。

## 接入及输出

| 对方已有的数据 | 调用方式 |
|---|---|
| 56 项、实际采样时刻、实际到达时刻和质量标志 | 使用 `sgcc_process_minute`。此接口可以复现训练版的报文时间处理。示例在 `example/timestamped_minute.c`。 |
| 原 v1.1 业务程序只提供 `float[56]` 和分钟起点 | 继续使用 `AlgorithmClient::processMinute` 或 `sgcc_process_minute_array`。该入口约定采样和到达均取分钟起点，采样年龄固定为 60 秒。 |

| 输出 | 现场解释 |
|---|---|
| `TotW_MPV` | 当前已结束分钟的光伏出力，单位 kW，正值表示发电。 |
| `REG_PB_ST.PV` | 光伏运行的概率及开关状态。 |
| `REG_PB_ST.ESS` | 能源站分表有功达到 5 kW 的概率及状态。 |
| `REG_PB_ST.EV` | 本版充电桩固定返回未知，概率为 NaN，状态为 2。 |
| `MD_ST` | 分钟状态码和可用标志。现场逻辑先读 ready，再读取相应结果。 |

同一进程可沿用原 C ABI 1、库名和字段顺序。升级时将 `lib/` 和 `bundle/` 成套切换，重新初始化每个总开的上下文。程序在 CPU 上直接读取四个二进制模型。

目录说明及接入细节见 [现场部署](docs/deployment_guide_zh.md)、[C 接口](docs/c_api_guide_zh.md)、[C/C++ 示例](docs/code_integration_guide_zh.md)、[56 项顺序和单位](docs/56_field_order_zh.md)及[上机验收](docs/runtime_validation_guide_zh.md)。
