FROM python:3.12-slim

WORKDIR /app
COPY . .

# Guled runs on the Python standard library only — no pip installs needed.
# GCM_ALLOW_PLAIN=1: the hosting edge (Render/Koyeb/Fly) provides HTTPS in front.
# GCM_SKIP_AUTOSEED=1: production starts empty and restores from GCM_SEED_URL if set.
ENV GCM_HOST=0.0.0.0 GCM_PORT=8080 GCM_ALLOW_PLAIN=1 GCM_SKIP_AUTOSEED=1 GCM_DB=/data/guled_credit_management.sqlite3
RUN mkdir -p /data

EXPOSE 8080
CMD ["sh", "-c", "GCM_PORT=${PORT:-8080} python3 server.py"]
