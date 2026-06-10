FROM denoland/deno:2.3-alpine
WORKDIR /app
COPY index.ts .
EXPOSE 8080
CMD ["deno", "run", "--allow-net=svcs.ebay.com", "--allow-env=PROXY_SECRET", "index.ts"]
