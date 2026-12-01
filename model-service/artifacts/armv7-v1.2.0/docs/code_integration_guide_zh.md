# C/C++ 集成示例

以下命令从 SDK 根目录运行。目标机运行预编译验收程序只需 shell 与基础运行库。自行编译示例时使用目标系统的编译器或对应的 ARMv7 硬浮点交叉编译器。

## 沿用原 C++ 封装

```sh
make -C example
./example/integration_example
```

此程序演示启动、加载和卸载，分钟回调由业务程序驱动。业务继续调用 `initAlgorithm()`、`onMinuteDataReady(t, minuteData)`、`shutdownAlgorithm()`。若应用已有 main，编译示例时定义 `SGCC_INTEGRATION_NO_MAIN`。代码使用 `dlopen`，链接时使用 `-ldl`。

## 传入真实采样与到达时刻

```sh
cc -std=c99 -Iinclude example/timestamped_minute.c -Llib -lsgcc_algorithm -o example/timestamped_minute
LD_LIBRARY_PATH="$PWD/lib" ./example/timestamped_minute
```

示例只推理一个合成分钟并打印 kW 和三项状态。集成时在 `sgcc_init` 后循环送入每个已完成分钟，退出时调用 `sgcc_release`。接入方可据 `minute_start_unix_us` 对齐分钟结果，据 `available_after_unix_us` 记录可用时刻。
