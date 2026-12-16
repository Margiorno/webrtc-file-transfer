const downloads = new Map();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("message", (event) => {
    const { type, id, name, size } = event.data;
    if (type !== "start") return;

    const port = event.ports[0];
    downloads.set(id, { name, size, port });
    port.postMessage("ready");
});

self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (!url.pathname.startsWith("/download/")) return;

    const id = url.pathname.slice("/download/".length);
    const download = downloads.get(id);
    if (!download) return;
    downloads.delete(id);

    const stream = new ReadableStream({
        start(controller) {
            download.port.onmessage = ({ data }) => {
                if (data === "end") {
                    controller.close();
                } else if (data === "abort") {
                    controller.error(new Error("Transfer aborted"));
                } else {
                    controller.enqueue(new Uint8Array(data));
                }
            };
        },
    });

    event.respondWith(
        new Response(stream, {
            headers: {
                "Content-Type": "application/octet-stream",
                "Content-Length": String(download.size),
                "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(download.name)}`,
            },
        }),
    );
});