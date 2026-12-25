import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useState, useRef } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ArrowLeft, Camera, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { isInstalledApp, dataURLtoFile } from "@/lib/utils";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/editar")({ component: EditarPerfil });

function EditarPerfil() {
  const { user, profile, refresh } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [nome, setNome] = useState(profile?.nome ?? "");
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url ?? "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const initials = (nome || profile?.email || "U").slice(0, 2).toUpperCase();

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;

    const name = file.name ? file.name.toLowerCase() : "";
    const mimeType = file.type ? file.type.toLowerCase() : "";
    const extMatch = name.match(/\.([a-z0-9]+)$/);
    const fileExt = extMatch ? extMatch[1] : "";

    const allowedExtensions = ["jpg", "jpeg", "png", "webp", "heic", "heif"];
    const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

    const hasValidExtension = allowedExtensions.includes(fileExt);
    const hasValidMime =
      allowedMimeTypes.includes(mimeType) ||
      (mimeType.startsWith("image/") &&
        !mimeType.includes("svg") &&
        !mimeType.includes("html") &&
        !mimeType.includes("xml"));

    if (!hasValidExtension || !hasValidMime) {
      toast.error("Por favor, envie um arquivo de imagem válido (PNG, JPEG, WEBP).");
      return;
    }

    setUploading(true);
    try {
      const path = `${user.id}/avatar-${Date.now()}.${fileExt}`;
      const { error } = await supabase.storage.from("avatars").upload(path, file, { upsert: true });
      if (error) throw error;
      const { data } = supabase.storage.from("avatars").getPublicUrl(path);
      setAvatarUrl(data.publicUrl);
      toast.success("Foto carregada");
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao enviar imagem");
    } finally {
      setUploading(false);
    }
  };

  const handleAvatarPick = async () => {
    if (isInstalledApp()) {
      try {
        const {
          Camera: CapCamera,
          CameraResultType,
          CameraSource,
        } = await import("@capacitor/camera");
        try {
          const check = await CapCamera.checkPermissions();
          if (check.photos !== "granted") {
            await CapCamera.requestPermissions({ permissions: ["photos"] });
          }
        } catch (permErr) {
          console.warn("[Capacitor Permissions Error]", permErr);
        }

        const photo = await CapCamera.getPhoto({
          quality: 85,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Photos,
        });

        if (photo.dataUrl && user) {
          setUploading(true);
          try {
            const file = await dataURLtoFile(photo.dataUrl, `avatar-${Date.now()}.jpg`);
            const path = `${user.id}/avatar-${Date.now()}.jpg`;
            const { error } = await supabase.storage
              .from("avatars")
              .upload(path, file, { upsert: true });
            if (error) throw error;
            const { data } = supabase.storage.from("avatars").getPublicUrl(path);
            setAvatarUrl(data.publicUrl);
            toast.success("Foto carregada");
          } catch (uploadErr) {
            console.error("Capacitor avatar upload error:", uploadErr);
            toast.error("Falha ao salvar avatar");
          } finally {
            setUploading(false);
          }
        }
      } catch (err: any) {
        console.error("Capacitor avatar picker error:", err);
        if (
          err?.message !== "User cancelled photos app" &&
          err?.message?.indexOf("cancelled") === -1
        ) {
          fileRef.current?.click();
        }
      }
    } else {
      fileRef.current?.click();
    }
  };

  const save = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ nome, avatar_url: avatarUrl || null })
      .eq("id", user.id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    toast.success(t("editProfile.success"));
    nav({ to: "/perfil" });
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      <header className="space-y-4 pt-1">
        <Link
          to="/perfil"
          className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("editProfile.title")}</h1>
      </header>

      <div className="flex flex-col items-center gap-3 py-2">
        <div className="relative group">
          <Avatar className="size-28 overflow-hidden bg-neutral-100 shadow-[0_18px_40px_-16px_rgb(0_0_0/0.25)] ring-1 ring-black/10">
            {avatarUrl && <AvatarImage src={avatarUrl} alt="avatar" className="object-cover" />}
            <AvatarFallback className="bg-neutral-100 text-3xl font-bold text-neutral-900">
              {initials}
            </AvatarFallback>
          </Avatar>
          <button
            onClick={handleAvatarPick}
            className="pressable absolute bottom-0.5 right-0.5 flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-white disabled:opacity-60"
            disabled={uploading}
          >
            {uploading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <Camera className="size-5" />
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.heic,.heif"
            className="sr-only absolute pointer-events-none w-0 h-0"
            onChange={onPickFile}
          />
        </div>
        <p className="text-sm font-medium text-primary">
          {t("editProfile.changePhoto")}
        </p>
      </div>

      <div className="space-y-5">
        <div className="space-y-2">
          <Label
            htmlFor="nome"
            className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55"
          >
            {t("editProfile.name")}
          </Label>
          <Input
            id="nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("editProfile.email")}
          </Label>
          <Input
            value={profile?.email ?? ""}
            disabled
            className="glass-pill h-[52px] px-5 text-[15px] font-medium text-black/55 opacity-70 shadow-none md:text-[15px]"
          />
        </div>
      </div>

      <Button
        className="pressable w-full h-[54px] rounded-full bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
        onClick={save}
        disabled={saving}
      >
        {saving && <Loader2 className="size-4 animate-spin mr-2" />}
        {t("editProfile.save")}
      </Button>
    </div>
  );
}
