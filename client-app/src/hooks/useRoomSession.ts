import { useState, useEffect } from "react";
import { roomApiService } from "../services/RoomApiService";
import { signalingService } from "../services/SignalingService";
import {
  webRtcService,
  IDLE_TRANSFER,
  type TransferState,
  type ChannelState,
} from "../services/WebRtcService";
import type {
  ClientId,
  ClientSecret,
  DeviceMetadata,
  GuestJoinRequestedPayload,
  JoinDecision,
  RoomCode,
  RoomState,
  SecurityMode,
} from "../types/Models";

export function useRoomSession() {
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<"HOST" | "GUEST" | null>(null);
  const [roomCode, setRoomCode] = useState<RoomCode | null>(null);
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [clientId, setClientId] = useState<ClientId | null>(null);
  const [clientSecret, setClientSecret] = useState<ClientSecret | null>(null);

  const [guestMetadata, setGuestMetadata] = useState<DeviceMetadata | null>(
    null,
  );
  const [hostTwoFactorCode, setHostTwoFactorCode] = useState<string | null>(
    null,
  );
  const [guestTwoFactorOptions, setGuestTwoFactorOptions] = useState<string[]>(
    [],
  );
  const [transfer, setTransfer] = useState<TransferState>(IDLE_TRANSFER);
  const [channelState, setChannelState] = useState<ChannelState>("connecting");

  useEffect(() => {
    const unsubscribe = signalingService.onMessage((msg) => {
      if (msg.state) {
        setRoomState(msg.state);
      }

      if (msg.type === "GUEST_JOIN_REQUESTED") {
        setRoomState("PENDING_HOST_APPROVAL");
        const payload = msg.payload as GuestJoinRequestedPayload | undefined;
        setGuestMetadata(payload?.deviceMetadata ?? null);
      }

      if (msg.type === "TWO_FACTOR_CHALLENGE") {
        setRoomState("PENDING_2FA");
        const payload = msg.payload as
          | { options?: string[] }
          | string[]
          | undefined;
        const options = Array.isArray(payload)
          ? payload
          : (payload?.options ?? []);
        setGuestTwoFactorOptions(options);
      }

      if (msg.type === "ROOM_ACTIVE") {
        setRoomState("ACTIVE");
      }

      if (msg.type === "JOIN_REJECTED" || msg.type === "PEER_DISCONNECTED") {
        webRtcService.close();
        setRoomState("CLOSED");
      }

      if (msg.type === "ERROR") {
        setError("Signaling error occurred in room session.");
      }

      if (msg.type === "SDP_OFFER") {
        webRtcService.handleOffer(msg.payload as RTCSessionDescriptionInit);
      }

      if (msg.type === "SDP_ANSWER") {
        webRtcService.handleAnswer(msg.payload as RTCSessionDescriptionInit);
      }

      if (msg.type === "ICE_CANDIDATE") {
        webRtcService.handleIceCandidate(msg.payload as RTCIceCandidateInit);
      }
    });

    return () => unsubscribe();
  }, []);
  useEffect(() => {
    if (role === "HOST" && roomState === "ACTIVE") {
      webRtcService.startAsHost();
    }
  }, [role, roomState]);

  useEffect(() => {
    webRtcService.onTransferUpdate = setTransfer;
    return () => {
      webRtcService.onTransferUpdate = null;
    };
  }, []);

  useEffect(() => {
    webRtcService.onChannelStateChange = setChannelState;
    return () => {
      webRtcService.onChannelStateChange = null;
    };
  }, []);

  const clearError = () => setError(null);

  const createRoom = async (securityMode: SecurityMode) => {
    try {
      setIsLoading(true);
      setError(null);
      const response = await roomApiService.createRoom(securityMode);
      await signalingService.connect(
        response.roomCode,
        response.hostId,
        response.hostSecret,
      );

      setRole("HOST");
      setRoomCode(response.roomCode);
      setRoomState(response.state);
      setClientId(response.hostId);
      setClientSecret(response.hostSecret);
    } catch (err) {
      console.error("Failed to create room:", err);
      setError(
        "Could not connect to the signaling server. Make sure Quarkus is running.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const joinRoom = async (codeToJoin: RoomCode) => {
    try {
      setIsLoading(true);
      setError(null);
      const response = await roomApiService.joinRoom(codeToJoin);
      await signalingService.connect(
        codeToJoin,
        response.guestId,
        response.guestSecret,
      );

      setRole("GUEST");
      setRoomCode(codeToJoin);
      setRoomState(response.state);
      setClientId(response.guestId);
      setClientSecret(response.guestSecret);
    } catch (err) {
      console.error("Failed to join room:", err);
      setError(
        `Room #${codeToJoin} was not found or is no longer accepting connections.`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const resolveJoin = async (decision: JoinDecision) => {
    if (!roomCode || !clientId || !clientSecret) return;

    try {
      setIsLoading(true);
      setError(null);
      const response = await roomApiService.resolveJoin(
        roomCode,
        clientId,
        clientSecret,
        decision,
      );
      setRoomState(response.state);

      const code =
        response.twoFactorCorrectCode ?? response.correctCode ?? null;
      if (code) {
        setHostTwoFactorCode(code);
      }
    } catch (err) {
      console.error("Failed to resolve join:", err);
      setError("Failed to process decision. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const submit2FA = async (selectedCode: string) => {
    if (!roomCode || !clientId || !clientSecret) return;

    try {
      setIsLoading(true);
      setError(null);
      const response = await roomApiService.submit2FA(
        roomCode,
        clientId,
        clientSecret,
        selectedCode,
      );
      setRoomState(response.state);
    } catch (err) {
      console.error("Failed 2FA verification:", err);
      setError(
        "Incorrect 2FA verification code. The session has been terminated.",
      );
      setRoomState("CLOSED");
    } finally {
      setIsLoading(false);
    }
  };

  const sendFile = (file: File) => webRtcService.offerFile(file);
  const acceptFile = () => webRtcService.acceptFile();
  const declineFile = () => webRtcService.declineFile();
  const resetTransfer = () => webRtcService.resetTransfer();

  const leaveRoom = () => {
    webRtcService.close();
    signalingService.disconnect();
    sessionStorage.clear();
    setError(null);
    setRole(null);
    setRoomCode(null);
    setRoomState(null);
    setClientId(null);
    setClientSecret(null);
    setGuestMetadata(null);
    setHostTwoFactorCode(null);
    setGuestTwoFactorOptions([]);
    setTransfer(IDLE_TRANSFER);
    setChannelState("connecting");
  };

  return {
    isLoading,
    error,
    clearError,
    role,
    roomCode,
    roomState,
    guestMetadata,
    hostTwoFactorCode,
    guestTwoFactorOptions,
    createRoom,
    joinRoom,
    resolveJoin,
    submit2FA,
    leaveRoom,
    transfer,
    acceptFile,
    declineFile,
    resetTransfer,
    sendFile,
    channelState,
  };
}
