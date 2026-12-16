import { signalingService } from "./SignalingService";

type SignalType = "SDP_OFFER" | "SDP_ANSWER" | "ICE_CANDIDATE";

export interface ReceivedFile {
  name: string;
  size: number;
}

const DEFAULT_CHUNK_SIZE = 64 * 1024;
const CHUNK_SIZE =
  (import.meta.env.DEV &&
    Number(new URLSearchParams(location.search).get("chunk"))) ||
  DEFAULT_CHUNK_SIZE;
const BUFFER_HIGH = 8 * 1024 * 1024;
const BUFFER_LOW = 1024 * 1024;

export class WebRtcService {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private sendSignal: (type: SignalType, payload: unknown) => void;
  private incomingMeta: { name: string; size: number } | null = null;
  private downloadPort: MessagePort | null = null;
  private receivedCount = 0;
  private receivedBytes = 0;
  private receiveStart = 0;
  onFileReceived: ((file: ReceivedFile) => void) | null = null;

  constructor(sendSignal: (type: SignalType, payload: unknown) => void) {
    this.sendSignal = sendSignal;
  }

  private createPeerConnection() {
    this.pc = new RTCPeerConnection();

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal("ICE_CANDIDATE", event.candidate.toJSON());
      }
    };

    this.pc.onconnectionstatechange = () => {
      console.log("[WebRTC] connectionState:", this.pc?.connectionState);
    };

    this.pc.ondatachannel = (event) => {
      this.setupChannel(event.channel);
    };
  }

  private setupChannel(channel: RTCDataChannel) {
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = BUFFER_LOW;

    channel.onopen = () => {
      console.log("[WebRTC] DataChannel open");
    };

    channel.onmessage = (event) => {
      if (typeof event.data === "string") {
        this.incomingMeta = JSON.parse(event.data);
        this.receivedBytes = 0;
        this.receivedCount = 0;
        this.receiveStart = performance.now();
        console.log("[WebRTC] incoming file:", this.incomingMeta);
        this.startDownload(this.incomingMeta!);
        return;
      }

      const chunk = event.data as ArrayBuffer;
      this.receivedBytes += chunk.byteLength;
      this.receivedCount++;
      this.downloadPort?.postMessage(chunk, [chunk]);

      if (!this.incomingMeta || this.receivedBytes < this.incomingMeta.size) {
        return;
      }

      this.downloadPort?.postMessage("end");
      this.downloadPort = null;

      console.log(
        "[WebRTC] file received:",
        this.incomingMeta.name,
        this.receivedBytes,
        "B in",
        this.receivedCount,
        "chunks,",
        Math.round(performance.now() - this.receiveStart),
        "ms",
      );
      this.onFileReceived?.({
        name: this.incomingMeta.name,
        size: this.receivedBytes,
      });
    };

    channel.onerror = (event) => {
      console.error("[WebRTC] DataChannel error:", event);
    };

    channel.onclose = () => {
      console.log("[WebRTC] DataChannel closed");
    };
  }

  private startDownload(meta: { name: string; size: number }) {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) {
      console.error("[WebRTC] Service Worker is not active");
      return;
    }

    const id = crypto.randomUUID();
    const { port1, port2 } = new MessageChannel();
    this.downloadPort = port1;

    port1.onmessage = (event) => {
      if (event.data !== "ready") return;
      const iframe = document.createElement("iframe");
      iframe.hidden = true;
      iframe.src = `/download/${id}`;
      document.body.appendChild(iframe);
    };

    worker.postMessage(
      { type: "start", id, name: meta.name, size: meta.size },
      [port2],
    );
  }

  async startAsHost() {
    this.createPeerConnection();
    this.setupChannel(this.pc!.createDataChannel("file-transfer"));

    await this.pc!.setLocalDescription(await this.pc!.createOffer());
    this.sendSignal("SDP_OFFER", this.pc!.localDescription);
  }

  async handleOffer(offer: RTCSessionDescriptionInit) {
    this.createPeerConnection();

    await this.pc!.setRemoteDescription(offer);
    await this.pc!.setLocalDescription(await this.pc!.createAnswer());
    this.sendSignal("SDP_ANSWER", this.pc!.localDescription);
  }

  async handleAnswer(answer: RTCSessionDescriptionInit) {
    await this.pc?.setRemoteDescription(answer);
  }

  async handleIceCandidate(candidate: RTCIceCandidateInit) {
    await this.pc?.addIceCandidate(candidate);
  }

  private waitForBufferLow(channel: RTCDataChannel): Promise<void> {
    return new Promise((resolve) => {
      channel.addEventListener("bufferedamountlow", () => resolve(), {
        once: true,
      });
    });
  }

  async sendFile(file: File) {
    const channel = this.channel;
    if (!channel || channel.readyState !== "open") {
      console.error("[WebRTC] DataChannel is not open");
      return;
    }

    console.log("[WebRTC] sending file:", file.name, file.size, "B");
    channel.send(JSON.stringify({ name: file.name, size: file.size }));

    const start = performance.now();
    let chunks = 0;
    let waits = 0;
    let maxBuffered = 0;

    try {
      for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
        if (channel.bufferedAmount > BUFFER_HIGH) {
          waits++;
          await this.waitForBufferLow(channel);
        }
        const chunk = await file
          .slice(offset, offset + CHUNK_SIZE)
          .arrayBuffer();
        channel.send(chunk);
        maxBuffered = Math.max(maxBuffered, channel.bufferedAmount);
        chunks++;
      }
    } catch (error) {
      console.error(
        "[WebRTC] send failed at chunk",
        chunks,
        "bufferedAmount:",
        channel.bufferedAmount,
        "B",
        error,
      );
      return;
    }

    console.log(
      "[WebRTC] sent",
      chunks,
      "chunks in",
      Math.round(performance.now() - start),
      "ms, waits:",
      waits,
      "max bufferedAmount:",
      maxBuffered,
      "B",
    );
  }

  close() {
    this.channel?.close();
    this.pc?.close();
    this.channel = null;
    this.pc = null;
  }
}

export const webRtcService = new WebRtcService((type, payload) =>
  signalingService.sendSignal(type, payload),
);
