FROM python:3.13.6-slim AS armv7-runtime
ARG DEBIAN_MIRROR=https://deb.debian.org
RUN sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && \
    apt-get update --error-on=any && apt-get install -y --no-install-recommends \
    gcc-arm-linux-gnueabihf libc6-dev-armhf-cross qemu-user-static \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /sdk
COPY model-service/artifacts/armv7-v1.2.0 ./
COPY model-service/native/armv7_bridge.c ./
RUN sha256sum -c SHA256SUMS && \
    arm-linux-gnueabihf-gcc -std=c11 -O2 -Wall -Wextra -Werror -Iinclude \
      armv7_bridge.c -Llib -lsgcc_algorithm -o sgcc_bridge && \
    qemu-arm-static -cpu cortex-a7 /usr/arm-linux-gnueabihf/lib/ld-linux-armhf.so.3 \
      --library-path /usr/arm-linux-gnueabihf/lib ./validation/sgcc_validate_armv7 && \
    mkdir -p /opt/sgcc-armv7 && \
    cp -L /usr/arm-linux-gnueabihf/lib/ld-linux-armhf.so.3 \
      /usr/arm-linux-gnueabihf/lib/libc.so.6 /usr/arm-linux-gnueabihf/lib/libm.so.6 \
      /usr/bin/qemu-arm-static sgcc_bridge /opt/sgcc-armv7/

FROM python:3.13.6-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN groupadd --system --gid 10001 model && useradd --system --uid 10001 --gid model --home /app model
WORKDIR /app
COPY model-service/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY model-service/app ./app
COPY model-service/artifacts ./artifacts
COPY --from=armv7-runtime /opt/sgcc-armv7 /opt/sgcc-armv7
RUN mkdir -p /opt/sgcc/energy_device_detection/outputs /opt/sgcc/energy_device_detection/pv_outputs
COPY SGCC-project/energy_device_detection/data_pipeline.py /opt/sgcc/energy_device_detection/
COPY SGCC-project/energy_device_detection/models.py /opt/sgcc/energy_device_detection/
COPY SGCC-project/energy_device_detection/predict.py /opt/sgcc/energy_device_detection/
COPY SGCC-project/energy_device_detection/predict_pv_disaggregation.py /opt/sgcc/energy_device_detection/
COPY SGCC-project/energy_device_detection/pv_disaggregation_models.py /opt/sgcc/energy_device_detection/
COPY SGCC-project/energy_device_detection/outputs/selected_model.pt /opt/sgcc/energy_device_detection/outputs/
COPY SGCC-project/energy_device_detection/pv_outputs/selected_pv_model.pt /opt/sgcc/energy_device_detection/pv_outputs/
COPY SGCC-project/energy_device_detection/outputs/*_checkpoint.pt /opt/sgcc/energy_device_detection/outputs/
COPY SGCC-project/energy_device_detection/pv_outputs/*_checkpoint.pt /opt/sgcc/energy_device_detection/pv_outputs/
RUN mkdir -p /var/lib/powergrid-models && chown -R model:model /app /opt/sgcc /var/lib/powergrid-models
USER 10001
EXPOSE 8000
CMD ["python","-m","uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--no-access-log"]
