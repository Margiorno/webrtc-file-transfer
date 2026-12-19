import { signalingService } from "./SignalingService";

type SignalType = "SDP_OFFER" | "SDP_ANSWER" | "ICE_CANDIDATE";

export interface FileInfo {
  name: string;
  size: number;
  type: string;
}

export type TransferPhase =
  | "idle"
  | "offered"
  | "transferring"
  | "done"
  | "declined"
  | "failed";

export interface TransferState {
  phase: TransferPhase;
  file: FileInfo | null;
  transferred: number;
  bytesPerSecond: number;
  error: string | null;
}

type ControlMessage =
  | { type: "offer"; file: FileInfo }
  | { type: "accept" }
  | { type: "decline" }
  | { type: "complete" };

export const IDLE_TRANSFER: TransferState = {
  phase: "idle",
  file: null,
  transferred: 0,
  bytesPerSecond: 0,
  error: null,
};

export type ChannelState = "connecting" | "open" | "closed";

const DEFAULT_CHUNK_SIZE = 64 * 1024;
const CHUNK_SIZE =
  (import.meta.env.DEV &&
    Number(new URLSearchParams(location.search).get("chunk"))) ||
  DEFAULT_CHUNK_SIZE;
const BUFFER_HIGH = 8 * 1024 * 1024;
const BUFFER_LOW = 1024 * 1024;
const PROGRESS_INTERVAL_MS = 100;

export class WebRtcService {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private sendSignal: (type: SignalType, payload: unknown) => void;
  private pendingFile: File | null = null;
  private incomingFile: FileInfo | null = null;
  private downloadPort: MessagePort | null = null;
  private receivedCount = 0;
  private receivedBytes = 0;
  private transferStart = 0;
  private lastProgressEmit = 0;
  private transfer: TransferState = IDLE_TRANSFER;
  onTransferUpdate: ((state: TransferState) => void) | null = null;
  onChannelStateChange: ((state: ChannelState) => void) | null = null;

  constructor(sendSignal: (type: SignalType, payload: unknown) => void) {
    this.sendSignal = sendSignal;
  }

  private setTransfer(next: Partial<TransferState>) {
    this.transfer = { ...this.transfer, ...next };
    this.lastProgressEmit = performance.now();
    this.onTransferUpdate?.(this.transfer);
  }

  private speed(transferred: number) {
    const seconds = (performance.now() - this.transferStart) / 1000;
    return seconds > 0 ? transferred / seconds : 0;
  }

  private reportProgress(transferred: number) {
    if (performance.now() - this.lastProgressEmit < PROGRESS_INTERVAL_MS)
      return;
    this.setTransfer({ transferred, bytesPerSecond: this.speed(transferred) });
  }

  private sendControl(message: ControlMessage) {
    this.channel?.send(JSON.stringify(message));
  }

  private createPeerConnection() {
    this.pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });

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
      this.onChannelStateChange?.("open");
    };

    channel.onmessage = (event) => {
      if (typeof event.data === "string") {
        this.handleControl(JSON.parse(event.data) as ControlMessage);
        return;
      }
      this.handleChunk(event.data as ArrayBuffer);
    };

    channel.onerror = (event) => {
      console.error("[WebRTC] DataChannel error:", event);
    };

    channel.onclose = () => {
      console.log("[WebRTC] DataChannel closed");
      this.handleChannelClosed();
    };
  }

  private handleChannelClosed() {
    this.onChannelStateChange?.("closed");
    this.downloadPort?.postMessage("abort");
    this.downloadPort = null;
    this.incomingFile = null;
    this.pendingFile = null;

    if (
      this.transfer.phase === "offered" ||
      this.transfer.phase === "transferring"
    ) {
      this.setTransfer({
        phase: "failed",
        error: "The other side disconnected.",
      });
    }
  }

  private handleControl(message: ControlMessage) {
    switch (message.type) {
      case "offer":
        this.incomingFile = message.file;
        console.log("[WebRTC] incoming file:", message.file);
        this.setTransfer({
          ...IDLE_TRANSFER,
          phase: "offered",
          file: message.file,
        });
        break;
      case "accept":
        if (this.pendingFile) void this.sendFile(this.pendingFile);
        break;
      case "decline":
        this.pendingFile = null;
        this.setTransfer({ phase: "declined" });
        break;
      case "complete": {
        const size = this.transfer.file?.size ?? 0;
        this.pendingFile = null;
        this.setTransfer({
          phase: "done",
          transferred: size,
          bytesPerSecond: this.speed(size),
        });
        break;
      }
    }
  }

  private handleChunk(chunk: ArrayBuffer) {
    const file = this.incomingFile;
    if (!file) return;

    this.receivedBytes += chunk.byteLength;
    this.receivedCount++;
    this.downloadPort?.postMessage(chunk, [chunk]);
    this.reportProgress(this.receivedBytes);

    if (this.receivedBytes < file.size) return;
    this.finishReceiving(file);
  }

  private finishReceiving(file: FileInfo) {
    this.downloadPort?.postMessage("end");
    this.downloadPort = null;
    this.incomingFile = null;
    this.sendControl({ type: "complete" });

    console.log(
      "[WebRTC] file received:",
      file.name,
      this.receivedBytes,
      "B in",
      this.receivedCount,
      "chunks,",
      Math.round(performance.now() - this.transferStart),
      "ms",
    );
    this.setTransfer({
      phase: "done",
      transferred: this.receivedBytes,
      bytesPerSecond: this.speed(this.receivedBytes),
    });
  }

  private startDownload(meta: FileInfo) {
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

  offerFile(file: File) {
    const channel = this.channel;
    if (!channel || channel.readyState !== "open") {
      console.error("[WebRTC] DataChannel is not open");
      this.setTransfer({
        ...IDLE_TRANSFER,
        phase: "failed",
        error: "The connection is not open.",
      });
      return;
    }

    const info: FileInfo = {
      name: file.name,
      size: file.size,
      type: file.type,
    };
    this.pendingFile = file;
    this.sendControl({ type: "offer", file: info });
    console.log("[WebRTC] offered file:", file.name, file.size, "B");
    this.setTransfer({ ...IDLE_TRANSFER, phase: "offered", file: info });
  }

  acceptFile() {
    const file = this.incomingFile;
    if (!file) return;

    this.receivedBytes = 0;
    this.receivedCount = 0;
    this.transferStart = performance.now();
    this.startDownload(file);
    this.sendControl({ type: "accept" });
    this.setTransfer({
      phase: "transferring",
      transferred: 0,
      bytesPerSecond: 0,
    });

    if (file.size === 0) this.finishReceiving(file);
  }

  declineFile() {
    if (!this.incomingFile) return;
    this.incomingFile = null;
    this.sendControl({ type: "decline" });
    this.setTransfer({ ...IDLE_TRANSFER });
  }

  resetTransfer() {
    this.pendingFile = null;
    this.setTransfer({ ...IDLE_TRANSFER });
  }

  private waitForBufferLow(channel: RTCDataChannel): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        channel.removeEventListener("bufferedamountlow", done);
        channel.removeEventListener("close", done);
        resolve();
      };
      channel.addEventListener("bufferedamountlow", done);
      channel.addEventListener("close", done);
    });
  }

  private async sendFile(file: File) {
    const channel = this.channel;
    if (!channel || channel.readyState !== "open") {
      this.setTransfer({
        phase: "failed",
        error: "The connection is not open.",
      });
      return;
    }

    console.log("[WebRTC] sending file:", file.name, file.size, "B");
    this.transferStart = performance.now();
    this.setTransfer({
      phase: "transferring",
      transferred: 0,
      bytesPerSecond: 0,
    });

    let chunks = 0;
    let waits = 0;
    let maxBuffered = 0;

    let queued = 0;
    const progressTimer = setInterval(() => {
      if (
        this.transfer.phase !== "transferring" ||
        channel.readyState !== "open"
      ) {
        clearInterval(progressTimer);
        return;
      }
      const sent = queued - channel.bufferedAmount;
      this.setTransfer({ transferred: sent, bytesPerSecond: this.speed(sent) });
      if (sent >= file.size) clearInterval(progressTimer);
    }, PROGRESS_INTERVAL_MS);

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
        queued += chunk.byteLength;
      }
    } catch (error) {
      clearInterval(progressTimer);
      if (this.channel !== channel) return;
      console.error(
        "[WebRTC] send failed at chunk",
        chunks,
        "bufferedAmount:",
        channel.bufferedAmount,
        "B",
        error,
      );
      this.setTransfer({ phase: "failed", error: "Sending the file failed." });
      return;
    }

    console.log(
      "[WebRTC] sent",
      chunks,
      "chunks in",
      Math.round(performance.now() - this.transferStart),
      "ms, waits:",
      waits,
      "max bufferedAmount:",
      maxBuffered,
      "B",
    );
  }

  close() {
    if (this.channel) {
      this.channel.onopen = null;
      this.channel.onclose = null;
      this.channel.onmessage = null;
      this.channel.onerror = null;
      this.channel.close();
    }
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.close();
    }
    this.downloadPort?.postMessage("abort");
    this.channel = null;
    this.pc = null;
    this.pendingFile = null;
    this.incomingFile = null;
    this.downloadPort = null;
    this.transfer = IDLE_TRANSFER;
  }
}

export const webRtcService = new WebRtcService((type, payload) =>
  signalingService.sendSignal(type, payload),
);
