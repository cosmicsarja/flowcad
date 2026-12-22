FROM ubuntu:22.04

# Avoid tzdata interactive prompt during apt install
ENV DEBIAN_FRONTEND=noninteractive

# INSTALL_KICAD=false (default) builds a small, fast image suitable for Render Free (512 MB RAM)
# using FlowCAD's pure-Python placement, 2-layer A* autorouter, ERC/DRC, and 3D fallback engine.
# Set INSTALL_KICAD=true on Render Starter/Standard+ (or Cloud Run/Railway) for native KiCad 8 + STEP libs.
ARG INSTALL_KICAD=false

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
        python3 \
        python3-pip \
    && if [ "$INSTALL_KICAD" = "true" ]; then \
        apt-get install -y --no-install-recommends \
            software-properties-common \
            wget \
            git \
            make \
        && add-apt-repository --yes ppa:kicad/kicad-8.0-releases \
        && apt-get update \
        && apt-get install -y --no-install-recommends \
            kicad \
            kicad-packages3d; \
    fi \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy dependencies first for better Docker layer caching
COPY requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt

# Environment defaults for containerized Linux deployments
ENV KICAD_CLI_PATH=kicad-cli
ENV KICAD_3D_DIR=/usr/share/kicad/3dmodels
ENV KICAD_FOOTPRINTS_DIR=/usr/share/kicad/footprints
ENV WORK_DIR=/app/tmp
ENV PYTHONUNBUFFERED=1

# Copy backend source
COPY . .

RUN mkdir -p /app/tmp

EXPOSE 8000

# Start FastAPI (respects dynamic PORT injected by Render/Railway/Cloud Run)
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
