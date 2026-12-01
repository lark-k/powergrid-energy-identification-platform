/* C99 example. Build from the SDK root as described in the integration guide. */
#include "sgcc_algorithm.h"
#include <inttypes.h>
#include <math.h>
#include <stdio.h>

int main(void) {
    sgcc_context *ctx = NULL;
    sgcc_init_options options = {0};
    options.struct_size = sizeof(options);
    options.abi_version = SGCC_ABI_VERSION;
    options.bundle_directory_utf8 = "./bundle";
    int rc = sgcc_init(&options, &ctx);
    if (rc < 0) { fprintf(stderr, "sgcc_init=%d\n", rc); return 1; }

    /* Synthetic completed minute, real installations fill all 56 measured values. */
    double data[56] = {3,1,1,1,0.45,0.15,0.15,0.15,230,230,230,5,5,5,0.87};
    sgcc_field_value fields[56];
    for (unsigned int k = 0; k < 56; ++k) {
        fields[k].field_id = k + 1;
        fields[k].quality = SGCC_QUALITY_VALID;
        fields[k].value = data[k];
    }
    sgcc_minute_input in = {0};
    in.abi_version = SGCC_ABI_VERSION;
    in.struct_size = sizeof(in);
    in.minute_start_unix_us = INT64_C(1786420800000000);
    in.sample_time_unix_us = in.minute_start_unix_us + INT64_C(1300000);
    in.arrival_time_unix_us = in.minute_start_unix_us + INT64_C(8500000);
    in.flags = SGCC_INPUT_OBSERVED | SGCC_INPUT_COMPLETE_MINUTE |
               SGCC_INPUT_SAMPLE_TIME_KNOWN | SGCC_INPUT_ARRIVAL_KNOWN;
    in.field_count = 56;
    in.fields = fields;
    sgcc_minute_output out = {0};
    out.struct_size = sizeof(out);
    out.abi_version = SGCC_ABI_VERSION;
    rc = sgcc_process_minute(ctx, &in, &out);
    if (rc >= 0 && out.resource_ready && out.pv_ready)
        printf("minute=%" PRId64 " PV_kW=%.6f PV=%u ESS=%u EV=%u\n",
               out.minute_start_unix_us, (double)out.pv_power_est_kw, out.pv_state,
               out.energy_station_state, out.charger_state);
    sgcc_release(ctx);
    return (rc < 0 || !out.pv_ready || !out.resource_ready || !isnan(out.charger_probability)) ? 1 : 0;
}
