#include <math.h>
#include <stdint.h>
#include <stdio.h>

#include "sgcc_algorithm.h"

/* Little-endian records shared with app/armv7_runner.py. One request is one window. */
typedef struct {
    int64_t minute, sample, arrival;
    uint64_t observed;
    double values[SGCC_MINUTE_ARRAY_COUNT];
} minute_record;

typedef struct {
    int32_t status;
    uint32_t resource_ready, pv_ready, pv_state, ess_state, charger_state, flags;
    float pv_probability, ess_probability, charger_probability, pv_kw;
    uint32_t reserved;
    double input_kw;
} result_record;

_Static_assert(sizeof(minute_record) == 480, "unexpected input layout");
_Static_assert(sizeof(result_record) == 56, "unexpected output layout");

static int serve(sgcc_context *context)
{
    uint32_t count;
    while (fread(&count, sizeof count, 1, stdin) == 1) {
        if (count == 0 || count > 19 || sgcc_reset(context) != SGCC_OK)
            return 1;

        double input_kw = NAN;
        sgcc_minute_output output;
        int32_t status = SGCC_ERR_RUNTIME;
        for (uint32_t i = 0; i < count; ++i) {
            minute_record row;
            if (fread(&row, sizeof row, 1, stdin) != 1)
                return 1;

            sgcc_field_value fields[SGCC_MINUTE_ARRAY_COUNT];
            for (uint32_t j = 0; row.observed && j < SGCC_MINUTE_ARRAY_COUNT; ++j) {
                fields[j] = (sgcc_field_value){j + 1,
                    isfinite(row.values[j]) ? SGCC_QUALITY_VALID : SGCC_QUALITY_INVALID,
                    row.values[j]};
            }
            sgcc_minute_input input = {
                .struct_size = sizeof input, .abi_version = SGCC_ABI_VERSION,
                .minute_start_unix_us = row.minute,
                .sample_time_unix_us = row.sample, .arrival_time_unix_us = row.arrival,
                .flags = row.observed ? SGCC_INPUT_OBSERVED | SGCC_INPUT_COMPLETE_MINUTE |
                    SGCC_INPUT_SAMPLE_TIME_KNOWN | SGCC_INPUT_ARRIVAL_KNOWN : 0,
                .field_count = row.observed ? SGCC_MINUTE_ARRAY_COUNT : 0,
                .fields = row.observed ? fields : NULL,
            };
            output = (sgcc_minute_output){.struct_size = sizeof output, .abi_version = SGCC_ABI_VERSION};
            status = sgcc_process_minute(context, &input, &output);
            if (status < 0) {
                fprintf(stderr, "sgcc_process_minute returned %d\n", status);
                return 1;
            }
            if (!output.pv_ready)
                input_kw = NAN;
            else if (!(output.flags & SGCC_OUTPUT_PV_SHORT_HOLD) && row.observed)
                input_kw = row.values[0];
        }
        result_record result = {status, output.resource_ready, output.pv_ready, output.pv_state,
            output.energy_station_state, output.charger_state, output.flags, output.pv_probability,
            output.energy_station_probability, output.charger_probability, output.pv_power_est_kw,
            0, input_kw};
        if (fwrite(&result, sizeof result, 1, stdout) != 1 || fflush(stdout) != 0)
            return 1;
    }
    return ferror(stdin) ? 1 : 0;
}

int main(int argc, char **argv)
{
    if (argc != 2)
        return 2;
    sgcc_init_options options = {.struct_size = sizeof options, .abi_version = SGCC_ABI_VERSION,
        .bundle_directory_utf8 = argv[1], .cpu_threads = 1};
    sgcc_context *context = NULL;
    int32_t status = sgcc_init(&options, &context);
    if (status != SGCC_OK) {
        fprintf(stderr, "sgcc_init returned %d\n", status);
        return 1;
    }
    int result = serve(context);
    sgcc_release(context);
    return result;
}
