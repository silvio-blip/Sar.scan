import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { sweepSuccess } from "@/lib/sweep-success";
import React, { useEffect, useMemo, useState, useRef } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ArrowLeft, Camera, Eye, EyeOff, Fingerprint, Loader2 } from "lucide-react";
import { GlassGrowModal, type GlassGrowOrigin } from "@/components/glass-grow-modal";
import { AvatarCropModal } from "@/components/avatar-crop-modal";
import { toast } from "@/lib/toast";
import { isInstalledApp } from "@/lib/utils";
import { useTranslation } from "@/lib/strings";
import { getMyPrivacyPrefs, updateMyPrivacyPrefs } from "@/lib/community";
import { useCommunityInbox } from "@/lib/community-inbox";
import {
  BIOMETRIC_LOCK_EVENT,
  authenticateBiometric,
  checkBiometricAvailable,
  getBiometricLockState,
  setBiometricLockEnabled,
} from "@/lib/biometric-lock";

export const Route = createFileRoute("/_app/perfil/editar")({ component: EditarPerfil });

function EditarPerfil() {
  const { user, profile, refresh } = useAuth();
  const { setPrivacyPrefs } = useCommunityInbox();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [nome, setNome] = useState(profile?.nome ?? "");
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url ?? "");
  const [saving, setSaving] = useState(false);
  const [publicProfile, setPublicProfile] = useState<boolean | null>(null);
  const [showOnlineStatus, setShowOnlineStatus] = useState(true);
  const [showReadReceipts, setShowReadReceipts] = useState(true);
  const [bioEnabled, setBioEnabled] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [showBioPassModal, setShowBioPassModal] = useState(false);
  const [bioModalOrigin, setBioModalOrigin] = useState<GlassGrowOrigin>(null);
  const [bioPassword, setBioPassword] = useState("");
  const [bioShowPass, setBioShowPass] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);
  const nomeDirtyRef = useRef(false);
  const avatarDirtyRef = useRef(false);

  useEffect(() => {
    if (!user?.id) {
      setBioEnabled(false);
      return;
    }
    let cancelled = false;
    void getBiometricLockState().then((st) => {
      if (!cancelled) setBioEnabled(st.enabled && st.userId === user.id);
    });
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean; userId?: string }>).detail;
      setBioEnabled(!!detail?.enabled && detail?.userId === user.id);
    };
    window.addEventListener(BIOMETRIC_LOCK_EVENT, onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(BIOMETRIC_LOCK_EVENT, onChanged);
    };
  }, [user?.id]);

  const hasPasswordIdentity = useMemo(() => {
    if (!user?.email) return false;
    const providers = (user.app_metadata?.providers as string[] | undefined) ?? [];
    return (
      providers.includes("email") ||
      Boolean(user.identities?.some((i) => i.provider === "email"))
    );
  }, [user]);

  const activateBiometricAfterCheck = async () => {
    if (!user?.id) return;
    setBioBusy(true);
    try {
      const res = await authenticateBiometric({
        title: "Ativar impressão digital",
        subtitle: "Confirma a tua impressão digital para proteger o Sar Scan",
      });
      if (!res.success) {
        if (!res.cancelled) {
          toast.error(res.error || "Não foi possível confirmar a impressão digital.");
        }
        return;
      }
      const saved = await setBiometricLockEnabled(true, user.id);
      if (saved) {
        setBioEnabled(true);
        toast.success("Bloqueio por impressão digital ativado.");
      } else {
        toast.error("Não foi possível guardar a configuração biométrica.");
      }
    } finally {
      setBioBusy(false);
    }
  };

  const handleToggleBiometric = async (next: boolean, originEl?: HTMLElement | null) => {
    if (!user?.id || bioBusy) return;
    if (!next) {
      setBioBusy(true);
      try {
        const res = await authenticateBiometric({
          title: "Desativar impressão digital",
          subtitle: "Confirma a tua identidade para desativar o bloqueio",
        });
        if (!res.success) {
          if (!res.cancelled) {
            toast.error(res.error || "Não foi possível confirmar a tua identidade.");
          }
          return;
        }
        await setBiometricLockEnabled(false, "");
        setBioEnabled(false);
        toast.success("Bloqueio por impressão digital desativado.");
      } finally {
        setBioBusy(false);
      }
      return;
    }

    const avail = await checkBiometricAvailable();
    if (!avail.available) {
      const msg =
        avail.reason === "web"
          ? "Disponível apenas na aplicação Android."
          : avail.reason === "none_enrolled"
            ? "Adiciona uma impressão digital nas Definições do Android primeiro."
            : avail.reason === "no_hardware"
              ? "Este dispositivo não tem leitor de impressão digital."
              : "Bloqueio por impressão digital indisponível neste dispositivo.";
      toast.error(msg);
      return;
    }

    if (hasPasswordIdentity) {
      if (originEl) {
        const r = originEl.getBoundingClientRect();
        setBioModalOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
      } else {
        setBioModalOrigin(null);
      }
      setBioPassword("");
      setBioShowPass(false);
      setBioError(null);
      setShowBioPassModal(true);
      return;
    }

    await activateBiometricAfterCheck();
  };

  const handleConfirmBioPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email || !bioPassword.trim() || bioBusy) return;
    setBioBusy(true);
    setBioError(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: bioPassword,
      });
      if (error) {
        setBioError("Palavra-passe incorreta. Tenta novamente.");
        return;
      }
      setShowBioPassModal(false);
      setBioPassword("");
      setBioBusy(false);
      await activateBiometricAfterCheck();
    } catch {
      setBioError("Não foi possível validar a palavra-passe.");
    } finally {
      setBioBusy(false);
    }
  };

  useEffect(() => {
    if (!nomeDirtyRef.current && profile?.nome != null) setNome(profile.nome);
    if (!avatarDirtyRef.current && profile?.avatar_url != null) setAvatarUrl(profile.avatar_url);
  }, [profile?.nome, profile?.avatar_url]);

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    void (async () => {
      try {
        const [{ data, error }, prefs] = await Promise.all([
          supabase
            .from("community_profiles")
            .select("profile_privacy")
            .eq("user_id", user.id)
            .maybeSingle(),
          getMyPrivacyPrefs(user.id),
        ]);
        if (!alive) return;
        setShowOnlineStatus(prefs.showOnlineStatus);
        setShowReadReceipts(prefs.showReadReceipts);
        if (error) {
          console.warn("[EditarPerfil] Erro ao ler privacidade:", error);
          setPublicProfile(false);
          return;
        }
        setPublicProfile(data?.profile_privacy === "public");
      } catch (err) {
        if (!alive) return;
        console.warn("[EditarPerfil] Falha ao ler privacidade:", err);
        setPublicProfile(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user?.id]);

  const [uploading, setUploading] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const cropObjectUrlRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initials = (nome || profile?.email || "U").slice(0, 2).toUpperCase();

  const closeCropModal = () => {
    setCropSrc(null);
    if (cropObjectUrlRef.current) {
      URL.revokeObjectURL(cropObjectUrlRef.current);
      cropObjectUrlRef.current = null;
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  useEffect(() => {
    return () => {
      if (cropObjectUrlRef.current) {
        URL.revokeObjectURL(cropObjectUrlRef.current);
        cropObjectUrlRef.current = null;
      }
    };
  }, []);

  const uploadCroppedAvatar = async (file: File) => {
    if (!user) return;
    setUploading(true);
    try {
      const path = `${user.id}/avatar-${Date.now()}.jpg`;
      const { error } = await supabase.storage
        .from("avatars")
        .upload(path, file, { upsert: true, contentType: "image/jpeg" });
      if (error) throw error;
      const { data } = supabase.storage.from("avatars").getPublicUrl(path);
      avatarDirtyRef.current = true;
      setAvatarUrl(data.publicUrl);
      closeCropModal();
      toast.success("Foto ajustada e carregada");
    } catch (e: any) {
      toast.error(e?.message ?? "Erro ao enviar imagem");
    } finally {
      setUploading(false);
    }
  };

  const onPickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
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
      e.target.value = "";
      return;
    }

    if (cropObjectUrlRef.current) {
      URL.revokeObjectURL(cropObjectUrlRef.current);
      cropObjectUrlRef.current = null;
    }
    const objUrl = URL.createObjectURL(file);
    cropObjectUrlRef.current = objUrl;
    setCropSrc(objUrl);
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
          quality: 90,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Photos,
        });

        if (photo.dataUrl && user) {
          if (cropObjectUrlRef.current) {
            URL.revokeObjectURL(cropObjectUrlRef.current);
            cropObjectUrlRef.current = null;
          }
          setCropSrc(photo.dataUrl);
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

  const makeSafeUsername = (seed: string) => {
    const cleaned = seed
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9_.]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24);
    return cleaned.length >= 3 ? cleaned : `user_${user?.id?.slice(0, 6) ?? "sar"}`;
  };

  const persistPrivacy = async (
    uid: string,
    isPublic: boolean,
    displayName: string,
    avatar: string | null,
  ) => {
    const privacy = isPublic ? "public" : "private";
    const { data: updated, error: updateErr } = await supabase
      .from("community_profiles")
      .update({
        profile_privacy: privacy,
        display_name: displayName.slice(0, 80),
        avatar_url: avatar,
      })
      .eq("user_id", uid)
      .select("user_id")
      .maybeSingle();

    if (updateErr) return updateErr;

    if (!updated) {
      const base = makeSafeUsername(displayName || user?.email?.split("@")[0] || "corredor");
      let lastErr: { code?: string; message?: string } | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const username =
          attempt === 0 ? base : `${base.slice(0, 19)}_${Math.random().toString(36).slice(2, 6)}`;
        const { error: insertErr } = await supabase.from("community_profiles").insert({
          user_id: uid,
          username,
          display_name: displayName.slice(0, 80),
          avatar_url: avatar,
          profile_privacy: privacy,
        });
        if (!insertErr) {
          lastErr = null;
          break;
        }
        if (insertErr.code === "23505") {
          const { data: raced } = await supabase
            .from("community_profiles")
            .update({ profile_privacy: privacy, display_name: displayName.slice(0, 80), avatar_url: avatar })
            .eq("user_id", uid)
            .select("user_id")
            .maybeSingle();
          if (raced) {
            lastErr = null;
            break;
          }
          lastErr = insertErr;
          continue;
        }
        return insertErr;
      }
      if (lastErr) return lastErr;
    }

    void import("@/lib/community")
      .then((m) => m.setCachedProfilePrivacy(uid, privacy))
      .catch(() => undefined);
    return null;
  };

  const save = async () => {
    if (!user) {
      toast.error("Sessão expirada. Inicia sessão novamente.");
      return;
    }
    const trimmedName = nome.trim();
    if (!trimmedName) {
      toast.error(t("editProfile.nameRequired"));
      return;
    }
    setSaving(true);
    try {
      const nextAvatar = avatarUrl || null;
      const { error } = await supabase
        .from("profiles")
        .update({ nome: trimmedName, avatar_url: nextAvatar })
        .eq("id", user.id);
      if (error) {
        const msg = String(error.message || "");
        toast.error(
          msg.includes("community_fold")
            ? "Falta correr o SQL de permissões (community_fold) no Supabase para guardar o perfil público."
            : msg,
        );
        return;
      }
      if (publicProfile !== null) {
        const privacyError = await persistPrivacy(user.id, publicProfile, trimmedName, nextAvatar);
        if (privacyError) {
          const msg = String(privacyError.message || "");
          toast.error(
            msg.includes("community_fold")
              ? "Falta correr o SQL de permissões (community_fold) no Supabase para guardar o perfil público."
              : msg || "Não foi possível guardar a privacidade do perfil.",
          );
          return;
        }
      }
      await Promise.all([
        updateMyPrivacyPrefs(user.id, { showOnlineStatus, showReadReceipts }).catch(() => undefined),
        setPrivacyPrefs({ showOnlineStatus, showReadReceipts }).catch(() => undefined),
      ]);
      await Promise.race([
        refresh(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
      ]);
      toast.success(t("editProfile.success"));
      try {
        sweepSuccess();
      } catch {
        // Não bloquear navegação se o efeito visual falhar.
      }
      nav({ to: "/perfil" });
    } catch (err: any) {
      toast.error(err?.message ?? "Erro ao guardar alterações.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-[260ms]">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("editProfile.title")}</h1>
      </header>

      <div className="flex flex-col items-center gap-3 py-2">
        <div className="relative group">
          <Avatar className="size-28 overflow-hidden bg-neutral-100 shadow-[0_18px_40px_-16px_rgb(0_0_0/0.25)] shadow-[0_10px_28px_rgba(0,0,0,0.10)]">
            {avatarUrl && <AvatarImage src={avatarUrl} alt="avatar" className="object-cover" />}
            <AvatarFallback className="bg-neutral-100 text-3xl font-bold text-neutral-900">
              {initials}
            </AvatarFallback>
          </Avatar>
          <GlassButton
            material="tinted"
            onClick={handleAvatarPick}
            aria-label={t("editProfile.changePhoto")}
            className="absolute bottom-0.5 right-0.5 bg-primary text-primary-foreground shadow-md"
            style={{ width: 40, height: 40, padding: 0 }}
            disabled={uploading}
          >
            {uploading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <Camera className="size-5" />
            )}
          </GlassButton>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.heic,.heif"
            className="sr-only absolute pointer-events-none w-0 h-0"
            onChange={onPickFile}
          />
        </div>
        <GlassButton
          size="sm"
          onClick={handleAvatarPick}
          disabled={uploading}
          className="text-sm text-primary"
        >
          {t("editProfile.changePhoto")}
        </GlassButton>
      </div>

      <div className="glass-card p-5">
        <div className="space-y-2">
          <Label
            htmlFor="nome"
            className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55"
          >
            {t("editProfile.name")}
          </Label>
          <GlassInput
            id="nome"
            size="lg"
            value={nome}
            onValueChange={(value) => {
              nomeDirtyRef.current = true;
              setNome(value);
            }}
            clearLabel={t("common.close")}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
      </div>

      <div className="glass-card liquid-card flex items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="font-bold text-neutral-900">Perfil público</p>
          <p className="mt-0.5 text-sm leading-snug text-black/55">
            {publicProfile
              ? "Apareces nas sugestões e na pesquisa da Comunidade."
              : "Privado: nunca apareces nas sugestões; só te encontram pelo nome exato."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={publicProfile === true}
          aria-label="Perfil público"
          disabled={publicProfile === null}
          onClick={() => setPublicProfile((v) => !v)}
          className={`relative h-8 w-14 shrink-0 cursor-pointer touch-manipulation rounded-full transition-colors after:absolute after:-inset-2 after:content-[''] disabled:opacity-40 ${publicProfile ? "bg-[#aeff00]" : "bg-black/22"}`}
        >
          <span className={`pointer-events-none absolute left-1 top-1 size-6 rounded-full bg-white shadow-sm ring-1 ring-black/10 transition-transform duration-200 ease-out ${publicProfile ? "translate-x-6" : "translate-x-0"}`} />
        </button>
      </div>

      <div className="glass-card liquid-card flex items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="font-bold text-neutral-900">Estado online</p>
          <p className="mt-0.5 text-sm leading-snug text-black/55">
            {showOnlineStatus
              ? "Os teus contactos veem quando estás online ou visto por último."
              : "Se desligares, também não vês quando os outros estão online."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={showOnlineStatus}
          aria-label="Estado online"
          onClick={() => setShowOnlineStatus((v) => !v)}
          className={`relative h-8 w-14 shrink-0 cursor-pointer touch-manipulation rounded-full transition-colors after:absolute after:-inset-2 after:content-[''] ${showOnlineStatus ? "bg-[#aeff00]" : "bg-black/22"}`}
        >
          <span className={`pointer-events-none absolute left-1 top-1 size-6 rounded-full bg-white shadow-sm ring-1 ring-black/10 transition-transform duration-200 ease-out ${showOnlineStatus ? "translate-x-6" : "translate-x-0"}`} />
        </button>
      </div>

      <div className="glass-card liquid-card flex items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="font-bold text-neutral-900">Visto</p>
          <p className="mt-0.5 text-sm leading-snug text-black/55">
            {showReadReceipts
              ? "Mostra o visto duplo verde quando as mensagens são lidas."
              : "Se desligares, também não vês quando os outros leem as tuas mensagens."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={showReadReceipts}
          aria-label="Visto"
          onClick={() => setShowReadReceipts((v) => !v)}
          className={`relative h-8 w-14 shrink-0 cursor-pointer touch-manipulation rounded-full transition-colors after:absolute after:-inset-2 after:content-[''] ${showReadReceipts ? "bg-[#aeff00]" : "bg-black/22"}`}
        >
          <span className={`pointer-events-none absolute left-1 top-1 size-6 rounded-full bg-white shadow-sm ring-1 ring-black/10 transition-transform duration-200 ease-out ${showReadReceipts ? "translate-x-6" : "translate-x-0"}`} />
        </button>
      </div>

      <div
        id="bio-lock-row"
        className="glass-card liquid-card flex items-center gap-4 p-5"
      >
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary">
          <Fingerprint className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-neutral-900">Impressão digital</p>
          <p className="mt-0.5 text-sm leading-snug text-black/55">
            {bioEnabled
              ? "Ativo: pede impressão digital ao abrir a aplicação."
              : "Protege o acesso ao Sar Scan com a tua impressão digital."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={bioEnabled}
          aria-label="Impressão digital"
          disabled={bioBusy}
          onClick={() => void handleToggleBiometric(!bioEnabled, document.getElementById("bio-lock-row"))}
          className={`relative h-8 w-14 shrink-0 cursor-pointer touch-manipulation rounded-full transition-colors after:absolute after:-inset-2 after:content-[''] disabled:opacity-40 ${bioEnabled ? "bg-[#aeff00]" : "bg-black/22"}`}
        >
          <span className={`pointer-events-none absolute left-1 top-1 size-6 rounded-full bg-white shadow-sm ring-1 ring-black/10 transition-transform duration-200 ease-out ${bioEnabled ? "translate-x-6" : "translate-x-0"}`} />
        </button>
      </div>

      <GlassButton
        material="tinted"
        size="lg"
        className="w-full bg-primary text-[15px] text-primary-foreground"
        style={{ height: 54 }}
        onClick={save}
        disabled={saving}
      >
        {saving && <Loader2 className="size-4 animate-spin" />}
        {t("editProfile.save")}
      </GlassButton>

      <GlassGrowModal
        variant="info"
        open={showBioPassModal}
        onClose={() => {
          if (bioBusy) return;
          setShowBioPassModal(false);
          setBioPassword("");
          setBioError(null);
        }}
        origin={bioModalOrigin}
        ariaLabel="Confirmar palavra-passe"
        closeLabel={t("common.close")}
        panelClassName="max-w-sm rounded-[28px]"
        contentClassName="rounded-[28px] p-6"
      >
        {(requestClose) => (
          <form onSubmit={(e) => void handleConfirmBioPassword(e)} className="space-y-4">
            <div className="space-y-2.5 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary">
                <Fingerprint className="size-6" />
              </div>
              <h2 className="ios-title text-black">Confirmar palavra-passe</h2>
              <p className="text-sm text-black/55">
                Introduz a palavra-passe da tua conta para ativar o desbloqueio por impressão digital.
              </p>
            </div>

            <div className="relative">
              <input
                type={bioShowPass ? "text" : "password"}
                value={bioPassword}
                onChange={(e) => {
                  setBioPassword(e.target.value);
                  if (bioError) setBioError(null);
                }}
                autoComplete="current-password"
                placeholder="Palavra-passe da conta"
                className="w-full rounded-2xl bg-black/[0.05] px-4 py-3 pr-11 text-sm text-black outline-none ring-1 ring-black/10 focus:ring-black/30"
              />
              <button
                type="button"
                aria-label={bioShowPass ? "Esconder palavra-passe" : "Mostrar palavra-passe"}
                onClick={() => setBioShowPass((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-black/45"
              >
                {bioShowPass ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>

            {bioError && (
              <p role="alert" className="text-center text-xs font-medium text-destructive">
                {bioError}
              </p>
            )}

            <div className="flex flex-row gap-3 pt-1">
              <GlassButton
                size="lg"
                disabled={bioBusy}
                className="flex-1 text-[15px] text-black"
                onClick={requestClose}
              >
                Cancelar
              </GlassButton>
              <GlassButton
                material="tinted"
                size="lg"
                disabled={bioBusy || !bioPassword.trim()}
                className="flex-1 bg-black text-[15px] text-white"
                type="submit"
              >
                {bioBusy ? <Loader2 className="size-4 animate-spin" /> : "Continuar"}
              </GlassButton>
            </div>
          </form>
        )}
      </GlassGrowModal>

      <AvatarCropModal
        open={Boolean(cropSrc)}
        imageSrc={cropSrc}
        saving={uploading}
        onCancel={closeCropModal}
        onConfirm={uploadCroppedAvatar}
      />
    </div>
  );
}
