#ifndef SGCC_EXAMPLE_ALGORITHM_CLIENT_H
#define SGCC_EXAMPLE_ALGORITHM_CLIENT_H

#include "sgcc_algorithm.h"

#include <cstddef>
#include <cstdint>

// 分钟数据项数，数组顺序见56项字段表。
constexpr std::size_t kFeatureCount = SGCC_MINUTE_ARRAY_COUNT;

// 单类资源的辨识概率和状态。
struct ResourceDecision
{
    float probability; // 资源辨识概率，范围[0,1]。
    int32_t state;     // 资源状态：0=OFF，1=ON，2=UNKNOWN。
};

// REG_PB_ST：三类资源的辨识结果。
struct ResourceResults
{
    ResourceDecision PV;  // 光伏资源的概率和状态。
    ResourceDecision ESS; // 能源站/储能资源的概率和状态。
    ResourceDecision EV;  // 充电桩资源的概率和状态。
};

// MD_ST：分钟输出的状态和有效性。
struct ModelStatus
{
    int32_t status;         // 状态码：0正常、1暖机、2部分不可用、负数表示调用失败。
    int32_t resource_ready; // 1可读取REG_PB_ST，0不可读取。
    int32_t pv_power_ready; // 1可读取TotW_MPV，0不可读取。
};

// 分钟输出，沿用终端数据项命名。
struct AlgorithmOutput
{
    ResourceResults REG_PB_ST; // 资源的辨识概率和最终状态。
    float TotW_MPV;           // 当前分钟分离得到的光伏功率，kW。
    ModelStatus MD_ST;        // 结果有效/模型是否就绪的状态信息。
};

// 每个测量点使用一个对象，同一对象的各项调用串行执行。
class AlgorithmClient
{
public:
    AlgorithmClient();  // 创建尚未加载的客户端，不启动算法。
    ~AlgorithmClient(); // 兜底释放模型和动态库，正常退出仍建议显式unload。

    AlgorithmClient(const AlgorithmClient&) = delete; // 对象独占动态库和上下文，不支持复制。
    AlgorithmClient& operator=(const AlgorithmClient&) = delete; // 对象独占动态库和上下文，不支持赋值复制。

    // libraryPath是动态库文件路径；bundlePath是配套bundle根目录。
    // 成功返回true；失败由lastError说明原因，重复load不会清空已有历史。
    bool load(const char* libraryPath, const char* bundlePath);

    // 时间戳为UTC Unix微秒的整分钟起点；数据计算完成后调用。
    // minuteData为当前分钟56项数据；result接收三个业务数据项。
    // true表示本分钟已接收，包括暖机/部分不可用；可用性见result.MD_ST。
    bool processMinute(int64_t minuteTimestamp,
                       const float minuteData[kFeatureCount],
                       AlgorithmOutput& result);

    void unload();         // 停止回调后释放；重复调用安全，不覆盖最近错误。
    bool isLoaded() const; // 查询动态库和上下文是否都已初始化。

    // 错误文本在下一次操作前有效；调用方需要长期保留时应自行复制。
    const char* lastError() const;

private:
    void* findSymbol(const char* symbolName); // 按导出名解析接口，失败保存中文诊断。

    static constexpr std::size_t kErrorCapacity = 512; // 错误文本缓冲区容量，含结束符。

    void* libraryHandle_;                 // dlopen返回的动态库句柄。
    sgcc_context* algorithmContext_;      // 当前测量点的算法上下文和分钟历史。
    sgcc_init_fn initFunction_;           // 动态解析的初始化函数。
    sgcc_process_minute_array_fn processFunction_; // 动态解析的单分钟数组函数。
    sgcc_release_fn releaseFunction_;     // 动态解析的上下文释放函数。
    char errorMessage_[kErrorCapacity];   // 最近一次失败的中文诊断文本。
};

#endif
