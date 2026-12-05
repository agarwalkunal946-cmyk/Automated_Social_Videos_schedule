# Backend image for hosting (Render, or any Docker host). Listens on $PORT (default 7860).
FROM python:3.11-slim

# FFmpeg renders clips; the fonts are the Linux ones app/captions.py looks for (Latin and Devanagari).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

# Run as an ordinary user, not root.
RUN useradd -m -u 1000 user && mkdir -p /home/user/app/data && chown -R user:user /home/user/app
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    HF_HOME=/home/user/.cache/huggingface \
    PYTHONUNBUFFERED=1
WORKDIR /home/user/app

COPY --chown=user requirements.txt .
RUN pip install --no-cache-dir --user -r requirements.txt

# Download the speech models during the build so the first edit doesn't wait for them.
# Small hosts (512 MB RAM) should set WHISPER_MODEL=tiny; bigger ones can use base.
RUN python -c "from faster_whisper import WhisperModel; [WhisperModel(name, device='cpu', compute_type='int8') for name in ('tiny', 'base')]"

COPY --chown=user app ./app

ENV PORT=7860
EXPOSE 7860
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips '*'"]
