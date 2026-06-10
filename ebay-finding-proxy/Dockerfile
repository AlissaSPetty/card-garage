FROM denoland/deno:alpine
WORKDIR /app
COPY index.ts .
EXPOSE 8080
CMD ["deno", "run", "--allow-net", "--allow-env=PROXY_SECRET", "index.ts"]
