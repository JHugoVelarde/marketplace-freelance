"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  createAvatarUploadUrlAction,
  saveAvatarUrlAction,
} from "@/modules/auth-profiles/team-avatar-actions";

interface AvatarUploaderProps {
  fullName: string;
  initialAvatarUrl: string | null;
}

function getInitials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function AvatarUploader({ fullName, initialAvatarUrl }: AvatarUploaderProps) {
  const router = useRouter();
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setSuccess(null);

    if (file.size > 2 * 1024 * 1024) {
      setError("La imagen no debe superar los 2 MB.");
      return;
    }

    setUploading(true);
    try {
      const signedRes = await createAvatarUploadUrlAction({ fileName: file.name });
      if (!signedRes.ok) {
        setError(signedRes.error.message);
        return;
      }

      const supabase = createBrowserSupabaseClient();
      const { error: uploadErr } = await supabase.storage
        .from("avatars")
        .uploadToSignedUrl(signedRes.data.path, signedRes.data.token, file);

      if (uploadErr) {
        setError(`Error al subir imagen: ${uploadErr.message}`);
        return;
      }

      const saveRes = await saveAvatarUrlAction({ avatarUrl: signedRes.data.publicUrl });
      if (!saveRes.ok) {
        setError(saveRes.error.message);
        return;
      }

      setAvatarUrl(saveRes.data.avatarUrl);
      setSuccess("Foto de perfil actualizada.");
      router.refresh();
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={fullName}
          className="h-14 w-14 rounded-full border object-cover"
        />
      ) : (
        <div className="flex h-14 w-14 items-center justify-center rounded-full border bg-muted text-sm font-bold text-foreground">
          {getInitials(fullName) || "U"}
        </div>
      )}

      <div className="space-y-1">
        <label className="inline-block cursor-pointer rounded border px-3 py-1.5 text-xs font-medium hover:bg-muted">
          {uploading ? "Subiendo foto..." : "Cambiar foto de perfil"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={uploading}
            onChange={handleFileChange}
            className="hidden"
          />
        </label>
        <p className="text-[11px] text-muted-foreground">JPG, PNG o WebP · Máx. 2 MB</p>
        {error && <p className="text-xs text-red-600">{error}</p>}
        {success && <p className="text-xs text-emerald-700">{success}</p>}
      </div>
    </div>
  );
}
