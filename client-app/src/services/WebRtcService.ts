import { signalingService } from "./SignalingService";

type SignalType = "SDP_OFFER" | "SDP_ANSWER" | "ICE_CANDIDATE";

export class WebRtcService {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private sendSignal: (type: SignalType, payload: unknown) => void;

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

    // Strona Gościa: kanał danych tworzy Host, Gość go tylko odbiera
    this.pc.ondatachannel = (event) => {
      this.setupChannel(event.channel);
    };
  }

  private setupChannel(channel: RTCDataChannel) {
    this.channel = channel;

    channel.onopen = () => {
      console.log("[WebRTC] DataChannel open");
      channel.send("hello");
    };

    channel.onmessage = (event) => {
      console.log("[WebRTC] received:", event.data);
    };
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
