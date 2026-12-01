#ifndef SGCC_EXAMPLE_INTEGRATION_EXAMPLE_H
#define SGCC_EXAMPLE_INTEGRATION_EXAMPLE_H

#include "algorithm_client.h"

// 程序启动时初始化算法库，返回是否成功。
bool initAlgorithm();

// 每分钟数据计算完成后调用一次。
// minuteTimestamp为UTC Unix微秒整分钟起点，minuteData为该分钟完整56项数组。
void onMinuteDataReady(int64_t minuteTimestamp,
                       const float minuteData[kFeatureCount]);

// 停止分钟回调后，程序退出时调用一次。
void shutdownAlgorithm();

#endif
