/* ARMv7算法库C接口，ABI_VERSION=1。
 * 每个测量点使用独立上下文，同一上下文的调用串行执行。 */
#ifndef SGCC_ALGORITHM_H
/* 头文件重复包含保护。 */
#define SGCC_ALGORITHM_H

#include <stdint.h>

/* C接口版本。 */
#define SGCC_ABI_VERSION UINT32_C(1)
/* 版本字符串容量，包含末尾零字符。 */
#define SGCC_INFO_STRING_CAPACITY 96

#if defined(_WIN32)
/* 动态库公开符号可见性，不改变函数名。 */
#define SGCC_API
/* C接口调用约定。 */
#define SGCC_CALL __cdecl
#elif defined(__GNUC__)
/* 动态库公开符号可见性，不改变函数名。 */
#define SGCC_API __attribute__((visibility("default")))
/* C接口调用约定。 */
#define SGCC_CALL
#else
/* 动态库公开符号可见性，不改变函数名。 */
#define SGCC_API
/* C接口调用约定。 */
#define SGCC_CALL
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* 算法上下文句柄。 */
typedef struct sgcc_context sgcc_context;

/* 输入已接受，两任务可用且历史完整。 */
#define SGCC_OK                   INT32_C(0)
/* 输入已接受，当前结果可用但历史尚未完整。 */
#define SGCC_STATUS_WARMUP        INT32_C(1)
/* 输入已接受，但至少一个任务结果不可用。 */
#define SGCC_STATUS_UNAVAILABLE   INT32_C(2)
/* 参数、结构大小、数组或有限数值检查失败。 */
#define SGCC_ERR_ARGUMENT        (-INT32_C(1))
/* C ABI版本不匹配。 */
#define SGCC_ERR_ABI             (-INT32_C(2))
/* 配置缺失、格式错误或文件完整性检查失败。 */
#define SGCC_ERR_CONFIG          (-INT32_C(3))
/* 模型加载失败。 */
#define SGCC_ERR_MODEL           (-INT32_C(4))
/* 时间值无效、非整分钟、重复或倒序。 */
#define SGCC_ERR_TIMESTAMP       (-INT32_C(5))
/* 已知源时间超出该分钟时间范围。 */
#define SGCC_ERR_FUTURE_DATA     (-INT32_C(6))
/* 字段编号、质量值或配置顺序不匹配。 */
#define SGCC_ERR_SCHEMA          (-INT32_C(7))
/* 运行错误，以返回码报告异常。 */
#define SGCC_ERR_RUNTIME         (-INT32_C(8))
/* 状态请求不受支持，例如库内持久化缓存。 */
#define SGCC_ERR_STATE           (-INT32_C(9))

/* 资源状态：未辨识为运行。 */
#define SGCC_STATE_OFF     UINT32_C(0)
/* 资源状态：辨识为运行。 */
#define SGCC_STATE_ON      UINT32_C(1)
/* 资源状态：本分钟不可用。 */
#define SGCC_STATE_UNKNOWN UINT32_C(2)

/* 本条是新观测记录，非历史值重复保持。 */
#define SGCC_INPUT_OBSERVED          UINT32_C(0x01)
/* 该自然分钟数据完整。 */
#define SGCC_INPUT_COMPLETE_MINUTE   UINT32_C(0x02)
/* sample_time_unix_us已知且应校验。 */
#define SGCC_INPUT_SAMPLE_TIME_KNOWN UINT32_C(0x04)
/* 到达时间已知。 */
#define SGCC_INPUT_ARRIVAL_KNOWN     UINT32_C(0x08)
/* 历史回放记录标记。 */
#define SGCC_INPUT_REPLAY            UINT32_C(0x10)

/* 资源辨识历史尚未完整。 */
#define SGCC_OUTPUT_RESOURCE_WARMUP UINT32_C(0x01)
/* 光伏功率历史尚未完整。 */
#define SGCC_OUTPUT_PV_WARMUP       UINT32_C(0x02)
/* 当前bundle策略的缺口分钟。 */
#define SGCC_OUTPUT_FIXED_GAP       UINT32_C(0x04)
/* 当前功率使用短时保持数据。 */
#define SGCC_OUTPUT_PV_SHORT_HOLD    UINT32_C(0x08)
/* 本分钟电压可疑。 */
#define SGCC_OUTPUT_SUSPECT_VOLTAGE  UINT32_C(0x10)
/* 源采样时间未知。 */
#define SGCC_OUTPUT_SAMPLE_UNKNOWN UINT32_C(0x20)

/* 该字段无效，通用接口按缺测处理。 */
#define SGCC_QUALITY_INVALID UINT32_C(0)
/* 该字段有效；有限零值也可为有效。 */
#define SGCC_QUALITY_VALID   UINT32_C(1)

/* 以下字段编号与终端56项数据顺序对应，数组下标为字段编号减1。 */
typedef uint32_t sgcc_field_id;
#define SGCC_FIELD_TOTW_MA            UINT32_C(1) /* TotW_MA */
#define SGCC_FIELD_PHW_A_MA           UINT32_C(2) /* PhW_phsA_MA */
#define SGCC_FIELD_PHW_B_MA           UINT32_C(3) /* PhW_phsB_MA */
#define SGCC_FIELD_PHW_C_MA           UINT32_C(4) /* PhW_phsC_MA */
#define SGCC_FIELD_TOTVAR_MA          UINT32_C(5) /* TotVar_MA */
#define SGCC_FIELD_PHVAR_A_MA         UINT32_C(6) /* PhVar_phsA_MA */
#define SGCC_FIELD_PHVAR_B_MA         UINT32_C(7) /* PhVar_phsB_MA */
#define SGCC_FIELD_PHVAR_C_MA         UINT32_C(8) /* PhVar_phsC_MA */
#define SGCC_FIELD_PHV_A              UINT32_C(9) /* PhV_phsA */
#define SGCC_FIELD_PHV_B              UINT32_C(10) /* PhV_phsB */
#define SGCC_FIELD_PHV_C              UINT32_C(11) /* PhV_phsC */
#define SGCC_FIELD_A_A                UINT32_C(12) /* A_phsA */
#define SGCC_FIELD_A_B                UINT32_C(13) /* A_phsB */
#define SGCC_FIELD_A_C                UINT32_C(14) /* A_phsC */
#define SGCC_FIELD_TOTPF_AA           UINT32_C(15) /* TotPF_AA */
#define SGCC_FIELD_TOTW_PSD           UINT32_C(16) /* TotW_PSD */
#define SGCC_FIELD_PHW_A_PSD          UINT32_C(17) /* PhW_phsA_PSD */
#define SGCC_FIELD_PHW_B_PSD          UINT32_C(18) /* PhW_phsB_PSD */
#define SGCC_FIELD_PHW_C_PSD          UINT32_C(19) /* PhW_phsC_PSD */
#define SGCC_FIELD_TOTVAR_PSD         UINT32_C(20) /* TotVar_PSD */
#define SGCC_FIELD_PHVAR_A_PSD        UINT32_C(21) /* PhVar_phsA_PSD */
#define SGCC_FIELD_PHVAR_B_PSD        UINT32_C(22) /* PhVar_phsB_PSD */
#define SGCC_FIELD_PHVAR_C_PSD        UINT32_C(23) /* PhVar_phsC_PSD */
#define SGCC_FIELD_TOTW_MCU           UINT32_C(24) /* TotW_MCU */
#define SGCC_FIELD_PHW_A_MCU          UINT32_C(25) /* PhW_phsA_MCU */
#define SGCC_FIELD_PHW_B_MCU          UINT32_C(26) /* PhW_phsB_MCU */
#define SGCC_FIELD_PHW_C_MCU          UINT32_C(27) /* PhW_phsC_MCU */
#define SGCC_FIELD_TOTW_MCD           UINT32_C(28) /* TotW_MCD */
#define SGCC_FIELD_PHW_A_MCD          UINT32_C(29) /* PhW_phsA_MCD */
#define SGCC_FIELD_PHW_B_MCD          UINT32_C(30) /* PhW_phsB_MCD */
#define SGCC_FIELD_PHW_C_MCD          UINT32_C(31) /* PhW_phsC_MCD */
#define SGCC_FIELD_TOTW_MEA           UINT32_C(32) /* TotW_MEA */
#define SGCC_FIELD_PHW_A_MEA          UINT32_C(33) /* PhW_phsA_MEA */
#define SGCC_FIELD_PHW_B_MEA          UINT32_C(34) /* PhW_phsB_MEA */
#define SGCC_FIELD_PHW_C_MEA          UINT32_C(35) /* PhW_phsC_MEA */
#define SGCC_FIELD_A_SCC              UINT32_C(36) /* A_SCC */
#define SGCC_FIELD_TOTVAR_MCU         UINT32_C(37) /* TotVar_MCU */
#define SGCC_FIELD_TOTVAR_MCD         UINT32_C(38) /* TotVar_MCD */
#define SGCC_FIELD_TOTVAR_MEA         UINT32_C(39) /* TotVar_MEA */
#define SGCC_FIELD_PHVAR_A_MEA        UINT32_C(40) /* PhVar_phsA_MEA */
#define SGCC_FIELD_PHVAR_B_MEA        UINT32_C(41) /* PhVar_phsB_MEA */
#define SGCC_FIELD_PHVAR_C_MEA        UINT32_C(42) /* PhVar_phsC_MEA */
#define SGCC_FIELD_TOTW_AAC           UINT32_C(43) /* TotW_AAC */
#define SGCC_FIELD_PHW_A_AAC          UINT32_C(44) /* PhW_phsA_AAC */
#define SGCC_FIELD_PHW_B_AAC          UINT32_C(45) /* PhW_phsB_AAC */
#define SGCC_FIELD_PHW_C_AAC          UINT32_C(46) /* PhW_phsC_AAC */
#define SGCC_FIELD_TOTVAR_AAC         UINT32_C(47) /* TotVar_AAC */
#define SGCC_FIELD_PHVAR_A_AAC        UINT32_C(48) /* PhVar_phsA_AAC */
#define SGCC_FIELD_PHVAR_B_AAC        UINT32_C(49) /* PhVar_phsB_AAC */
#define SGCC_FIELD_PHVAR_C_AAC        UINT32_C(50) /* PhVar_phsC_AAC */
#define SGCC_FIELD_IMBNG_TOTW        UINT32_C(51) /* ImbNg_TotW */
#define SGCC_FIELD_IMBNG_TOTVAR      UINT32_C(52) /* ImbNg_TotVar */
#define SGCC_FIELD_TOTW_MEC           UINT32_C(53) /* TotW_MEC */
#define SGCC_FIELD_TOTVAR_MEC         UINT32_C(54) /* TotVar_MEC */
#define SGCC_FIELD_TOTW_MTS           UINT32_C(55) /* TotW_MTS */
#define SGCC_FIELD_TOTVAR_MTS         UINT32_C(56) /* TotVar_MTS */

/* 通用入口的单个业务字段。 */
typedef struct sgcc_field_value
{
    uint32_t field_id; /* 业务字段编号，见56_field_order_zh.md。 */
    uint32_t quality; /* SGCC_QUALITY_INVALID或SGCC_QUALITY_VALID。 */
    double value; /* 未归一化的业务值；通用接口将无效/非有限值按缺测处理。 */
} sgcc_field_value;

/* 初始化选项，字符串由调用方管理。 */
typedef struct sgcc_init_options
{
    uint32_t struct_size; /* 填写sizeof对应结构，使用默认内存对齐。 */
    uint32_t abi_version; /* 填写SGCC_ABI_VERSION。 */
    const char *bundle_directory_utf8; /* 配套bundle根目录；init复制字符串，不保留调用方指针。 */
    const char *main_meter_id_utf8; /* 测量点标识，一个上下文对应一个测量点。 */
    const char *state_cache_path_utf8; /* 当前只允许NULL/空串，不支持库内闪存缓存。 */
    uint32_t cpu_threads; /* CPU线程数，0使用库默认设置。 */
    uint32_t flags; /* 标志位，见对应常量及接口说明。 */
    uint32_t reserved[8]; /* 保留字段，当前填写0。 */
} sgcc_init_options;

/* 通用入口分钟记录，复杂缺测/质量/时间场景使用。 */
typedef struct sgcc_minute_input
{
    uint32_t struct_size; /* 填写sizeof对应结构，使用默认内存对齐。 */
    uint32_t abi_version; /* 填写SGCC_ABI_VERSION。 */

    int64_t minute_start_unix_us; /* 数据所属自然分钟起点，UTC Unix微秒，须整分钟对齐。 */
    int64_t sample_time_unix_us; /* 可选源采样时间，UTC Unix微秒；未知则不设置对应标志。 */
    int64_t arrival_time_unix_us; /* 可选到达时间，UTC Unix微秒，范围见扩展接口说明。 */
    uint32_t flags; /* 标志位，见对应常量及接口说明。 */
    uint32_t field_count; /* fields条目数，最多56项，允许缺字段。 */
    const sgcc_field_value *fields; /* 业务字段数组，顺序任意，仅须在调用期间有效。 */
    uint32_t reserved[8]; /* 保留字段，当前填写0。 */
} sgcc_minute_input;

/* 通用分钟输出。 */
typedef struct sgcc_minute_output
{
    uint32_t struct_size; /* 填写sizeof对应结构，使用默认内存对齐。 */
    uint32_t abi_version; /* 填写SGCC_ABI_VERSION。 */
    int64_t minute_start_unix_us; /* 数据所属自然分钟起点，UTC Unix微秒，须整分钟对齐。 */
    int64_t available_after_unix_us; /* 该分钟完成后可获取结果的时刻，UTC Unix微秒。 */
    uint32_t resource_ready; /* REG_PB_ST可用标志：1可读，0不可用。 */
    uint32_t pv_ready; /* TotW_MPV可用标志：1可读，0不可用。 */
    float pv_probability; /* 光伏资源概率，范围[0,1]。 */
    float energy_station_probability; /* 能源站/储能概率，范围[0,1]。 */
    float charger_probability; /* 充电桩概率，范围[0,1]。 */
    uint32_t pv_state; /* 光伏状态：OFF/ON/UNKNOWN。 */
    uint32_t energy_station_state; /* 能源站/储能状态。 */
    uint32_t charger_state; /* 充电桩状态。 */
    float pv_power_est_kw; /* 当前分钟光伏功率，单位kW。 */
    int32_t status_code; /* 状态码，非负表示已接收，负数表示失败且历史不推进。 */
    uint32_t flags; /* 标志位，见对应常量及接口说明。 */
    uint32_t reserved[8]; /* 保留字段，当前填写0。 */
} sgcc_minute_output;

/* ABI、库和任务版本查询结果。 */
typedef struct sgcc_info
{
    uint32_t struct_size; /* 填写sizeof对应结构，使用默认内存对齐。 */
    uint32_t abi_version; /* 填写SGCC_ABI_VERSION。 */
    char library_version[SGCC_INFO_STRING_CAPACITY]; /* 动态库版本字符串，零字符结束。 */
    char resource_model_version[SGCC_INFO_STRING_CAPACITY]; /* 资源任务版本字符串，初始化前查询时为空。 */
    char pv_model_version[SGCC_INFO_STRING_CAPACITY]; /* 光伏功率任务版本字符串，初始化前查询时为空。 */
    uint32_t reserved[8]; /* 保留字段，当前填写0。 */
} sgcc_info;

/* 分钟数组项数。 */
#define SGCC_MINUTE_ARRAY_COUNT UINT32_C(56)

/* 数组接口输出，与C++业务字段映射见接口说明。 */
typedef struct sgcc_simple_result_t
{
    int32_t resource_ready; /* REG_PB_ST可用标志：1可读，0不可用。 */
    int32_t pv_power_ready; /* TotW_MPV可用标志：1可读，0不可用。 */
    float pv_probability; /* 光伏资源概率，范围[0,1]。 */
    float ess_probability; /* 能源站/储能概率，范围[0,1]。 */
    float ev_probability; /* 充电桩概率，范围[0,1]。 */
    int32_t pv_state; /* 光伏状态：OFF/ON/UNKNOWN。 */
    int32_t ess_state; /* 能源站/储能状态。 */
    int32_t ev_state; /* 充电桩状态。 */
    float pv_power_kw; /* 当前分钟光伏功率，单位kW。 */
    int32_t status; /* 状态码，非负表示已接收，负数表示失败。 */
} sgcc_simple_result_t;

/* 初始化一次。options是初始化选项，context接收新句柄；失败时*context为NULL。 */
SGCC_API int32_t SGCC_CALL sgcc_init(const sgcc_init_options *options, sgcc_context **context);
/* 扩展通用分钟接口。context为句柄，input为业务记录，output为兼容ABI结果。 */
SGCC_API int32_t SGCC_CALL sgcc_process_minute(sgcc_context *context, const sgcc_minute_input *input,
                                           sgcc_minute_output *output);

/* 推荐底层数组入口。context为句柄，minute_timestamp为UTC Unix微秒整分钟起点；values为完整有效的56项float，result接收兼容ABI结果。 */
SGCC_API int32_t SGCC_CALL sgcc_process_minute_array(sgcc_context *context,
    int64_t minute_timestamp, const float values[56], sgcc_simple_result_t *result);

/* 显式清空context的内存历史，不加载另一设备的记录。 */
SGCC_API int32_t SGCC_CALL sgcc_reset(sgcc_context *context);

/* 查询版本。context为NULL可查ABI/库版本；info需按结构规范初始化。 */
SGCC_API int32_t SGCC_CALL sgcc_get_info(const sgcc_context *context, sgcc_info *info);
/* 释放context；NULL安全。全部上下文释放后才可dlclose。 */
SGCC_API void SGCC_CALL sgcc_release(sgcc_context *context);

/* sgcc_init_fn：与对应导出函数完全一致的dlsym函数指针类型。 */
typedef int32_t (SGCC_CALL *sgcc_init_fn)(const sgcc_init_options *, sgcc_context **);
/* sgcc_process_minute_fn：与对应导出函数完全一致的dlsym函数指针类型。 */
typedef int32_t (SGCC_CALL *sgcc_process_minute_fn)(sgcc_context *, const sgcc_minute_input *, sgcc_minute_output *);
/* sgcc_process_minute_array_fn：与对应导出函数完全一致的dlsym函数指针类型。 */
typedef int32_t (SGCC_CALL *sgcc_process_minute_array_fn)(sgcc_context *, int64_t, const float *, sgcc_simple_result_t *);
/* sgcc_reset_fn：与对应导出函数完全一致的dlsym函数指针类型。 */
typedef int32_t (SGCC_CALL *sgcc_reset_fn)(sgcc_context *);
/* sgcc_get_info_fn：与对应导出函数完全一致的dlsym函数指针类型。 */
typedef int32_t (SGCC_CALL *sgcc_get_info_fn)(const sgcc_context *, sgcc_info *);
/* sgcc_release_fn：与对应导出函数完全一致的dlsym函数指针类型。 */
typedef void (SGCC_CALL *sgcc_release_fn)(sgcc_context *);

#ifdef __cplusplus
}
#endif
#endif
