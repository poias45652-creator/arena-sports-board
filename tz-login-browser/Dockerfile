FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends chromium xvfb xauth fonts-noto-cjk ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 10001 loginbrowser
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py player.html test_server.py ./
RUN python -m unittest -q test_server.py
USER loginbrowser
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["xvfb-run","-a","--server-args=-screen 0 1100x820x24 -nolisten tcp","python","server.py"]
