#include "integration_example.h"

#include <cstdio>

namespace
{
AlgorithmClient algorithm; // 当前测量点的算法客户端。
}

// 程序启动时初始化算法库。
bool initAlgorithm()
{
    // 示例路径相对程序工作目录，可按安装配置调整。
    if (!algorithm.load("./lib/libsgcc_algorithm.so", "./bundle"))
    {
        // 初始化失败时记录原因。
        std::fprintf(stderr, "算法启动失败：%s\n", algorithm.lastError());
        return false;
    }
    return true;
}

// minuteTimestamp是UTC Unix微秒的自然分钟起点，minuteData是该分钟已算好的数组。
void onMinuteDataReady(int64_t minuteTimestamp,
                       const float minuteData[kFeatureCount])
{
    AlgorithmOutput result{}; // 分钟输出：REG_PB_ST、TotW_MPV、MD_ST。
    if (!algorithm.processMinute(minuteTimestamp, minuteData, result))
    {
        std::fprintf(stderr, "本分钟跳过：%s\n", algorithm.lastError());
        return;
    }

    if (result.MD_ST.resource_ready)
    {
        // 在此使用REG_PB_ST更新资源辨识结果。
        std::printf("REG_PB_ST：PV=%.6f，ESS=%.6f，EV=%.6f，状态=%d/%d/%d\n",
                    result.REG_PB_ST.PV.probability, result.REG_PB_ST.ESS.probability,
                    result.REG_PB_ST.EV.probability, result.REG_PB_ST.PV.state,
                    result.REG_PB_ST.ESS.state, result.REG_PB_ST.EV.state);
    }

    if (result.MD_ST.pv_power_ready)
    {
        // 根据MD_ST判断当前分钟光伏功率是否可用。
        std::printf("TotW_MPV：%.6f kW\n", result.TotW_MPV);
    }

    if (result.MD_ST.status == SGCC_STATUS_WARMUP)
    {
        // 历史尚未完整；ready为1的结果仍可用作暖机估计。
        std::fprintf(stderr, "MD_ST：本分钟已接收，算法处于暖机阶段\n");
    }
}

// 程序退出时释放资源。
void shutdownAlgorithm()
{
    algorithm.unload();
    if (*algorithm.lastError())
    {
        std::fprintf(stderr, "算法最近一次错误：%s\n", algorithm.lastError());
    }
}

#ifndef SGCC_INTEGRATION_NO_MAIN
// 独立编译入口，集成时可使用应用程序自身的main。
int main()
{
    if (!initAlgorithm())
    {
        return 1;
    }

    // 应用程序在分钟数据计算完成后调用onMinuteDataReady。
    // 独立示例展示初始化和退出，分钟调用由应用程序驱动。
    // 定义SGCC_INTEGRATION_NO_MAIN可仅编译三个接入函数。

    shutdownAlgorithm();
    return 0;
}
#endif
