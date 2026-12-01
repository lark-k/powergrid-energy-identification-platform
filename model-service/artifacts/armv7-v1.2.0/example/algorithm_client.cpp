#include "algorithm_client.h"

#include <dlfcn.h>

#include <cstdio>
#include <limits>

namespace
{
// status为C接口错误码，返回对应中文说明。
const char* describeError(int32_t status)
{
    switch (status)
    {
        case SGCC_ERR_ARGUMENT:
            return "参数无效，请检查指针及56项数据是否全部为有限数值";
        case SGCC_ERR_ABI:
            return "接口版本不匹配，请检查头文件和动态库版本";
        case SGCC_ERR_CONFIG:
            return "配置文件缺失、格式错误或完整性校验失败";
        case SGCC_ERR_MODEL:
            return "模型加载失败，请检查配套文件和运行环境";
        case SGCC_ERR_TIMESTAMP:
            return "时间戳无效，请检查微秒单位、整分钟对齐及递增顺序";
        case SGCC_ERR_FUTURE_DATA:
            return "时间信息违反接口约束";
        case SGCC_ERR_SCHEMA:
            return "输入字段或配置不符合接口规范";
        case SGCC_ERR_RUNTIME:
            return "算法运行失败，请保留日志并检查系统资源";
        case SGCC_ERR_STATE:
            return "算法状态无效或请求了不支持的状态恢复方式";
        default:
            return "未识别的错误码，请保留返回值以便排查";
    }
}

// 将C接口结果映射为REG_PB_ST、TotW_MPV和MD_ST。
void mapOutput(const sgcc_simple_result_t& rawResult, AlgorithmOutput& result)
{
    result.REG_PB_ST.PV = {rawResult.pv_probability, rawResult.pv_state};
    result.REG_PB_ST.ESS = {rawResult.ess_probability, rawResult.ess_state};
    result.REG_PB_ST.EV = {rawResult.ev_probability, rawResult.ev_state};
    result.TotW_MPV = rawResult.pv_power_kw;
    result.MD_ST = {rawResult.status, rawResult.resource_ready, rawResult.pv_power_ready};
}

// 未加载时将业务结果标记为不可用。
void setUnavailableResult(AlgorithmOutput& result)
{
    result = {};
    const float unavailable = std::numeric_limits<float>::quiet_NaN(); // 不可用数值标记。
    result.REG_PB_ST.PV = {unavailable, SGCC_STATE_UNKNOWN};
    result.REG_PB_ST.ESS = {unavailable, SGCC_STATE_UNKNOWN};
    result.REG_PB_ST.EV = {unavailable, SGCC_STATE_UNKNOWN};
    result.TotW_MPV = unavailable;
    result.MD_ST.status = SGCC_ERR_STATE;
}
}

// 构造时只清空句柄，加载工作由load显式执行。
AlgorithmClient::AlgorithmClient()
    : libraryHandle_(nullptr),
      algorithmContext_(nullptr),
      initFunction_(nullptr),
      processFunction_(nullptr),
      releaseFunction_(nullptr),
      errorMessage_{}
{
}

// 析构兜底清理，防止异常退出业务作用域时遗漏释放。
AlgorithmClient::~AlgorithmClient()
{
    unload();
}

// libraryPath为库路径，bundlePath为配置/模型根目录；按顺序完成加载与初始化。
bool AlgorithmClient::load(const char* libraryPath, const char* bundlePath)
{
    if (isLoaded())
    {
        // 重复加载时保留当前上下文及分钟历史。
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "算法库已加载；如需更换版本，请先停止分钟调用并unload");
        return false;
    }

    if (!libraryPath || !*libraryPath || !bundlePath || !*bundlePath)
    {
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "动态库路径和bundle路径不能为空");
        return false;
    }

    errorMessage_[0] = '\0';
    libraryHandle_ = dlopen(libraryPath, RTLD_NOW | RTLD_LOCAL);
    if (!libraryHandle_)
    {
        const char* loaderError = dlerror(); // 动态加载器提供的具体失败原因。
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "无法加载算法动态库：%s",
                      loaderError ? loaderError : "动态加载器未提供详细信息");
        return false;
    }

    initFunction_ = reinterpret_cast<sgcc_init_fn>(findSymbol("sgcc_init"));
    if (!initFunction_)
    {
        unload();
        return false;
    }

    processFunction_ = reinterpret_cast<sgcc_process_minute_array_fn>(
        findSymbol("sgcc_process_minute_array"));
    if (!processFunction_)
    {
        unload();
        return false;
    }

    releaseFunction_ = reinterpret_cast<sgcc_release_fn>(findSymbol("sgcc_release"));
    if (!releaseFunction_)
    {
        unload();
        return false;
    }

    sgcc_init_options options{}; // 初始化参数；保留字段填写0，其余使用默认设置。
    options.struct_size = sizeof(options);
    options.abi_version = SGCC_ABI_VERSION;
    options.bundle_directory_utf8 = bundlePath;

    const int32_t status = initFunction_(&options, &algorithmContext_); // 初始化返回码。
    if (status != SGCC_OK || !algorithmContext_)
    {
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "算法模型初始化失败（返回码%d）：%s",
                      static_cast<int>(status), describeError(status));
        unload();
        return false;
    }

    return true;
}

// 每分钟只调用一次底层数组接口；result仅做业务名称映射。
bool AlgorithmClient::processMinute(int64_t minuteTimestamp,
                                    const float minuteData[kFeatureCount],
                                    AlgorithmOutput& result)
{
    if (!isLoaded())
    {
        setUnavailableResult(result);
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "算法库尚未初始化，请先调用load");
        return false;
    }

    sgcc_simple_result_t rawResult{}; // C接口分钟输出。
    const int32_t status = processFunction_(algorithmContext_, minuteTimestamp,
                                           minuteData, &rawResult); // 本分钟C接口返回码。
    mapOutput(rawResult, result);
    if (status < SGCC_OK)
    {
        // 单分钟错误不释放上下文，下一分钟仍可继续调用。
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "本分钟算法调用失败（返回码%d）：%s",
                      static_cast<int>(status), describeError(status));
        return false;
    }

    errorMessage_[0] = '\0';
    return true;
}

// 释放算法上下文和动态库资源。
void AlgorithmClient::unload()
{
    // 先释放算法上下文，再卸载动态库。
    if (algorithmContext_ && releaseFunction_)
    {
        releaseFunction_(algorithmContext_);
    }
    algorithmContext_ = nullptr;
    initFunction_ = nullptr;
    processFunction_ = nullptr;
    releaseFunction_ = nullptr;

    if (libraryHandle_)
    {
        void* libraryHandle = libraryHandle_; // 保存待关闭句柄，先清除对象内的所有权。
        libraryHandle_ = nullptr;
        if (dlclose(libraryHandle) != 0)
        {
            const char* loaderError = dlerror(); // 本次卸载的动态加载器诊断。
            std::snprintf(errorMessage_, sizeof(errorMessage_),
                          "卸载算法动态库失败：%s",
                          loaderError ? loaderError : "动态加载器未提供详细信息");
        }
    }
    // 正常释放保留最近错误，便于调用方记录失败原因。
}

// 仅查询加载状态，不推进分钟历史。
bool AlgorithmClient::isLoaded() const
{
    return libraryHandle_ && algorithmContext_ && processFunction_ && releaseFunction_;
}

// 返回对象内错误缓冲区，调用方不应释放或长期保存这个指针。
const char* AlgorithmClient::lastError() const
{
    return errorMessage_;
}

// symbolName为固定C导出名；动态转换细节集中在本实现文件。
void* AlgorithmClient::findSymbol(const char* symbolName)
{
    // 先清空旧错误，避免把之前的动态加载器错误误认为本次dlsym失败。
    dlerror();
    void* symbol = dlsym(libraryHandle_, symbolName); // 本次解析得到的接口地址。
    const char* loaderError = dlerror(); // 本次解析错误，不能复用上一次dlerror。
    if (loaderError || !symbol)
    {
        std::snprintf(errorMessage_, sizeof(errorMessage_),
                      "未找到%s接口：%s", symbolName,
                      loaderError ? loaderError : "接口地址为空");
        return nullptr;
    }
    return symbol;
}
