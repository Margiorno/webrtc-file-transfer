import { useRef, useState, type DragEvent } from "react";
import type {
  ChannelState,
  FileInfo,
  TransferState,
} from "../../services/WebRtcService";
import { formatBytes } from "../../utils/format";

interface TransferStepProps {
  role: "HOST" | "GUEST";
  channelState: ChannelState;
  transfer: TransferState;
  onSendFile: (file: File) => void;
  onAcceptFile: () => void;
  onDeclineFile: () => void;
  onResetTransfer: () => void;
}

const primaryButton =
  "w-full py-4 rounded-2xl bg-stone-900 text-stone-50 font-bold hover:bg-stone-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors";
const secondaryButton =
  "w-full py-4 rounded-2xl bg-stone-200 text-stone-800 font-bold hover:bg-stone-300 cursor-pointer transition-colors";

export function TransferStep(props: TransferStepProps) {
  return props.role === "HOST" ? (
    <HostTransfer {...props} />
  ) : (
    <GuestTransfer {...props} />
  );
}

function HostTransfer({
  transfer,
  channelState,
  onSendFile,
  onResetTransfer,
}: TransferStepProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const startOver = () => {
    setSelectedFile(null);
    onResetTransfer();
  };

  switch (transfer.phase) {
    case "idle":
      return (
        <div className="space-y-4">
          <FileDropZone file={selectedFile} onSelect={setSelectedFile} />
          <button
            onClick={() => selectedFile && onSendFile(selectedFile)}
            disabled={!selectedFile || channelState !== "open"}
            className={primaryButton}
          >
            {channelState === "open" ? "Send file" : "Connecting…"}
          </button>
        </div>
      );
    case "offered":
      return (
        <div className="space-y-4">
          {transfer.file && <FileInfoCard file={transfer.file} />}
          <p className="flex items-center justify-center gap-2 text-sm text-stone-500">
            <span className="w-4 h-4 border-2 border-stone-400 border-t-transparent rounded-full animate-spin" />
            Waiting for the guest to accept the file…
          </p>
        </div>
      );
    case "transferring":
      return <TransferProgress transfer={transfer} label="Sending…" />;
    case "done":
      return (
        <div className="space-y-4">
          <TransferProgress transfer={transfer} label="File delivered" />
          <button onClick={startOver} className={secondaryButton}>
            Send another file
          </button>
        </div>
      );
    case "declined":
    case "failed":
      return (
        <div className="space-y-4">
          <ErrorMessage
            text={
              transfer.phase === "declined"
                ? "The guest declined the file."
                : (transfer.error ?? "The transfer failed.")
            }
          />
          <button onClick={startOver} className={secondaryButton}>
            Choose another file
          </button>
        </div>
      );
  }
}

function GuestTransfer({
  transfer,
  channelState,
  onAcceptFile,
  onDeclineFile,
}: TransferStepProps) {
  switch (transfer.phase) {
    case "idle":
    case "declined":
      return (
        <p className="py-10 text-center text-sm text-stone-500">
          {channelState === "open"
            ? "Waiting for the host to send a file…"
            : "Connecting to the host…"}
        </p>
      );
    case "offered":
      return (
        <div className="space-y-4">
          <p className="text-center text-sm font-semibold text-stone-700">
            The host wants to send you a file
          </p>
          {transfer.file && <FileInfoCard file={transfer.file} />}
          <p className="text-center text-xs text-stone-500">
            Only accept files from people you trust.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={onDeclineFile} className={secondaryButton}>
              Decline
            </button>
            <button
              onClick={onAcceptFile}
              className="w-full py-4 rounded-2xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 cursor-pointer transition-colors"
            >
              Accept & download
            </button>
          </div>
        </div>
      );
    case "transferring":
      return <TransferProgress transfer={transfer} label="Receiving…" />;
    case "done":
      return (
        <TransferProgress transfer={transfer} label="Saved to Downloads" />
      );
    case "failed":
      return <ErrorMessage text={transfer.error ?? "The transfer failed."} />;
  }
}

function FileDropZone({
  file,
  onSelect,
}: {
  file: File | null;
  onSelect: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files[0];
    if (dropped) onSelect(dropped);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ")
          inputRef.current?.click();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`flex flex-col items-center justify-center gap-2 min-h-56 px-6 py-10 rounded-3xl border-2 border-dashed text-center cursor-pointer transition-colors ${
        dragging
          ? "border-stone-900 bg-stone-100"
          : "border-stone-300 bg-stone-50 hover:border-stone-500"
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          if (chosen) onSelect(chosen);
          event.target.value = "";
        }}
      />
      {file ? (
        <>
          <p className="text-lg font-bold text-stone-900 break-all">
            {file.name}
          </p>
          <p className="text-sm text-stone-500">{formatBytes(file.size)}</p>
          <p className="text-xs text-stone-400">
            Click or drop another file to change
          </p>
        </>
      ) : (
        <>
          <p className="text-lg font-bold text-stone-900">Drop a file here</p>
          <p className="text-sm text-stone-500">
            or click to choose one from your device
          </p>
        </>
      )}
    </div>
  );
}

function FileInfoCard({ file }: { file: FileInfo }) {
  const dot = file.name.lastIndexOf(".");
  const extension = dot > 0 ? file.name.slice(dot + 1, dot + 5) : "file";

  return (
    <div className="flex items-center gap-4 p-4 rounded-2xl bg-stone-50 border border-stone-200 text-left">
      <div className="w-12 h-12 shrink-0 rounded-xl bg-stone-900 text-stone-50 flex items-center justify-center text-xs font-bold uppercase">
        {extension}
      </div>
      <div className="min-w-0">
        <p className="font-bold text-stone-900 truncate">{file.name}</p>
        <p className="text-sm text-stone-500">
          {formatBytes(file.size)} · {file.type || "unknown type"}
        </p>
      </div>
    </div>
  );
}

function TransferProgress({
  transfer,
  label,
}: {
  transfer: TransferState;
  label: string;
}) {
  const size = transfer.file?.size ?? 0;
  const percent =
    size > 0 ? Math.min(100, (transfer.transferred / size) * 100) : 100;

  return (
    <div className="space-y-3">
      {transfer.file && <FileInfoCard file={transfer.file} />}
      <div className="flex justify-between text-sm font-semibold text-stone-700">
        <span>{label}</span>
        <span>{Math.floor(percent)}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(percent)}
        className="h-3 rounded-full bg-stone-200 overflow-hidden"
      >
        <div
          className="h-full bg-emerald-600 transition-[width] duration-200"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="flex justify-between text-xs text-stone-500">
        <span>
          {formatBytes(transfer.transferred)} / {formatBytes(size)}
        </span>
        <span>{formatBytes(transfer.bytesPerSecond)}/s</span>
      </div>
    </div>
  );
}

function ErrorMessage({ text }: { text: string }) {
  return (
    <p className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm font-semibold text-red-800 text-center">
      {text}
    </p>
  );
}
