import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArchiveRestore,
  Camera,
  Check,
  Crown,
  Loader2,
  LogOut,
  Pencil,
  Search,
  Shield,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import {
  addGroupMembers,
  createGroupConversation,
  deleteGroupConversation,
  listFriends,
  removeGroupMember,
  setGroupMemberRole,
  updateGroupSettings,
  type ConversationSummary,
} from "@/lib/community";
import { toPerson, type Person } from "@/lib/community-person";

const normText = (v: string) =>
  v
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

function SheetBackdrop({
  onClose,
  children,
  fullHeight = false,
}: {
  onClose: () => void;
  children: React.ReactNode;
  fullHeight?: boolean;
}) {
  // Bloqueia scroll e pull-to-refresh da página enquanto o modal está aberto.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
    };
  }, []);

  // Portal no document.body: garante fundo escuro/blur a cobrir 100% do ecrã,
  // incluindo barras de topo e navegação (sem cortes de containers transformados).
  return createPortal(
    <motion.div
      data-no-elastic="1"
      data-no-swipe="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      onTouchMove={(e) => {
        if (e.target === e.currentTarget) e.preventDefault();
      }}
      className="fixed inset-0 z-[220] flex items-end justify-center bg-black/55 p-3 backdrop-blur-sm sm:items-center"
      style={{ overscrollBehavior: "none" }}
    >
      <motion.div
        data-no-elastic="1"
        data-no-swipe="true"
        initial={{ y: 52, opacity: 0, scaleX: 0.9, scaleY: 1.12 }}
        animate={{ y: 0, opacity: 1, scaleX: 1, scaleY: 1 }}
        exit={{ y: 36, opacity: 0, scaleX: 0.94, scaleY: 1.06 }}
        transition={{
          type: "spring",
          stiffness: 380,
          damping: 26,
          mass: 0.82,
        }}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        className={`liquid-surface flex w-full max-w-[440px] flex-col overflow-hidden rounded-[28px] bg-white text-black shadow-[0_24px_64px_rgba(0,0,0,0.42)] ${
          fullHeight ? "max-h-[88dvh]" : "max-h-[84dvh]"
        }`}
        style={{ overscrollBehavior: "contain", transformOrigin: "50% 90%" }}
      >
        {children}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

async function uploadGroupImage(userId: string, file: File): Promise<string | null> {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!["jpg", "jpeg", "png", "webp"].includes(ext)) {
    toast.error("Formato inválido. Usa PNG, JPG ou WEBP.");
    return null;
  }
  const path = `${userId}/group-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("avatars").upload(path, file, { upsert: true });
  if (error) {
    toast.error("Não foi possível carregar a foto do grupo.");
    return null;
  }
  return supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl;
}

export function ConversationOptionsSheet({
  targetName,
  currentNickname,
  isDirect,
  archived,
  onSaveNickname,
  onToggleArchive,
  onViewProfile,
  onClose,
}: {
  targetName: string;
  currentNickname: string;
  isDirect: boolean;
  archived: boolean;
  onSaveNickname: (nickname: string) => Promise<void>;
  onToggleArchive: (nextArchived: boolean) => Promise<void>;
  onViewProfile?: () => void;
  onClose: () => void;
}) {
  const [editingNick, setEditingNick] = useState(false);
  const [nick, setNick] = useState(currentNickname);
  const [busy, setBusy] = useState(false);

  const saveNick = async () => {
    setBusy(true);
    try {
      await onSaveNickname(nick);
      toast.success(nick.trim() ? "Alcunha guardada." : "Alcunha removida.");
      onClose();
    } catch {
      toast.error("Não foi possível guardar a alcunha.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-bold text-black">
              {currentNickname || targetName}
            </p>
            {currentNickname && (
              <p className="truncate text-xs text-black/50">Nome original: {targetName}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06]"
          >
            <X className="size-4" />
          </button>
        </div>

        {editingNick ? (
          <div className="mt-4 space-y-3">
            <label className="block text-xs font-semibold uppercase tracking-wide text-black/50">
              Alcunha (só tu vês)
            </label>
            <input
              value={nick}
              onChange={(e) => setNick(e.target.value)}
              maxLength={40}
              placeholder={targetName}
              autoFocus
              className="w-full rounded-2xl bg-black/[0.05] px-4 py-3 text-sm font-medium text-black outline-none placeholder:text-black/40"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void saveNick()}
                disabled={busy}
                className="pressable flex flex-1 items-center justify-center gap-2 rounded-full bg-black py-3 text-sm font-bold text-white disabled:opacity-50"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                Guardar
              </button>
              {currentNickname && (
                <button
                  type="button"
                  onClick={() => {
                    setNick("");
                    void onSaveNickname("").then(() => {
                      toast.success("Alcunha removida.");
                      onClose();
                    });
                  }}
                  className="pressable rounded-full bg-red-50 px-4 py-3 text-sm font-bold text-red-600"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            {isDirect && (
              <button
                type="button"
                onClick={() => setEditingNick(true)}
                className="pressable flex w-full items-center gap-3 rounded-2xl bg-black/[0.05] px-4 py-3 text-left text-sm font-semibold text-black"
              >
                <Pencil className="size-4 shrink-0" />
                {currentNickname ? "Editar alcunha" : "Colocar alcunha"}
              </button>
            )}
            {isDirect && onViewProfile && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onViewProfile();
                }}
                className="pressable flex w-full items-center gap-3 rounded-2xl bg-black/[0.05] px-4 py-3 text-left text-sm font-semibold text-black"
              >
                <User className="size-4 shrink-0" />
                Ver perfil
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void onToggleArchive(!archived).then(() => {
                  toast.success(archived ? "Conversa desarquivada." : "Conversa arquivada.");
                  onClose();
                });
              }}
              className="pressable flex w-full items-center gap-3 rounded-2xl bg-black/[0.05] px-4 py-3 text-left text-sm font-semibold text-black"
            >
              {archived ? (
                <>
                  <ArchiveRestore className="size-4 shrink-0" />
                  Desarquivar conversa
                </>
              ) : (
                <>
                  <Archive className="size-4 shrink-0" />
                  Arquivar conversa
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </SheetBackdrop>
  );
}

export function CreateGroupSheet({
  myId,
  friends,
  nicknames = {},
  onCreated,
  onClose,
}: {
  myId: string;
  friends: Person[];
  nicknames?: Record<string, string>;
  onCreated: (conversationId: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [onlyAdminsEdit, setOnlyAdminsEdit] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [freshFriends, setFreshFriends] = useState<Person[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Atualiza amigos direto da BD ao abrir o modal para mostrar TODOS os amigos
  // (mesmo que alguém tenha acabado de aceitar pedido e ainda não estivesse em cache).
  useEffect(() => {
    let active = true;
    setLoadingFriends(true);
    listFriends(myId)
      .then((res) => {
        if (!active) return;
        const people = (res.friends ?? [])
          .map(toPerson)
          .filter((p): p is Person => !!p && p.id !== myId);
        setFreshFriends(people);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingFriends(false);
      });
    return () => {
      active = false;
    };
  }, [myId]);

  const allPeople = useMemo(() => {
    const byId = new Map<string, Person>();
    for (const p of [...freshFriends, ...friends]) {
      if (!p?.id || p.id === myId) continue;
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
    return [...byId.values()].sort((a, b) =>
      (nicknames[a.id] || a.name).localeCompare(nicknames[b.id] || b.name, "pt"),
    );
  }, [freshFriends, friends, myId, nicknames]);

  const filteredPeople = useMemo(() => {
    const q = normText(searchQuery.trim());
    if (!q) return allPeople;
    return allPeople.filter((f) => {
      const nick = nicknames[f.id] || "";
      return (
        normText(nick).includes(q) ||
        normText(f.name).includes(q) ||
        normText(f.username || "").includes(q)
      );
    });
  }, [allPeople, searchQuery, nicknames]);

  const selectedPeople = useMemo(
    () => allPeople.filter((p) => selected.has(p.id)),
    [allPeople, selected],
  );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleCreate = async () => {
    const clean = name.trim();
    if (!clean) {
      toast.error("Escolhe um nome para o grupo.");
      return;
    }
    if (selected.size === 0) {
      toast.error("Seleciona pelo menos 1 pessoa para convidar.");
      return;
    }
    setSaving(true);
    try {
      const id = await createGroupConversation(myId, clean, [...selected], {
        avatarUrl,
        onlyAdminsEdit,
      });
      toast.success("Convites enviados! O grupo ativa assim que alguém aceitar.");
      onCreated(id);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível criar o grupo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetBackdrop onClose={onClose} fullHeight>
      {/* Cabeçalho fixo */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-full bg-black text-[#4ade80]">
            <Users className="size-4" strokeWidth={2} />
          </span>
          <p className="text-lg font-bold text-black">Novo grupo</p>
        </div>
        <button
          type="button"
          aria-label="Fechar"
          onClick={onClose}
          className="pressable flex size-8 items-center justify-center rounded-full bg-black/[0.06]"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Área central com scroll independente (sem ativar pull-to-refresh) */}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
        style={{ WebkitOverflowScrolling: "touch", touchAction: "pan-y" }}
      >
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="pressable relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08] ring-1 ring-black/10"
            aria-label="Escolher foto do grupo"
          >
            {avatarUrl ? (
              <>
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                <span className="absolute bottom-0 right-0 flex size-5 items-center justify-center rounded-full bg-black text-white">
                  <Camera className="size-3" />
                </span>
              </>
            ) : uploading ? (
              <Loader2 className="size-5 animate-spin text-black/60" />
            ) : (
              <Camera className="size-5 text-black/55" />
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setUploading(true);
              const url = await uploadGroupImage(myId, f);
              if (url) setAvatarUrl(url);
              setUploading(false);
            }}
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Nome do grupo"
            className="min-w-0 flex-1 rounded-2xl bg-black/[0.05] px-4 py-3 text-sm font-semibold text-black outline-none placeholder:text-black/40"
          />
        </div>

        <button
          type="button"
          onClick={() => setOnlyAdminsEdit((v) => !v)}
          className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl bg-black/[0.04] px-3.5 py-2.5 text-left"
        >
          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-black">
            <Shield className="size-4 shrink-0 text-[#16a34a]" />
            Só admins editam nome e foto
          </span>
          <span
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
              onlyAdminsEdit ? "bg-[#16a34a]" : "bg-black/20"
            }`}
          >
            <span
              className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${
                onlyAdminsEdit ? "translate-x-[22px]" : "translate-x-0.5"
              }`}
            />
          </span>
        </button>

        <div className="mt-4 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-black/50">
            Convidar pessoas ({selected.size})
          </p>
          {loadingFriends && <Loader2 className="size-3.5 animate-spin text-black/40" />}
        </div>
        <p className="mt-0.5 text-xs text-black/45">
          Cada pessoa recebe um convite e precisa de aceitar antes de o grupo ficar ativo.
        </p>

        {/* Chips das pessoas já selecionadas */}
        {selectedPeople.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {selectedPeople.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id)}
                className="pressable flex items-center gap-1.5 rounded-full bg-black px-2.5 py-1 text-xs font-semibold text-white"
              >
                <span className="max-w-[120px] truncate">{nicknames[p.id] || p.name}</span>
                <X className="size-3 shrink-0 text-[#4ade80]" />
              </button>
            ))}
          </div>
        )}

        {/* Pesquisa de amigos para adicionar um a um */}
        <label className="mt-3 flex items-center gap-2 rounded-2xl bg-black/[0.05] px-3.5 py-2.5">
          <Search className="size-4 shrink-0 text-black/40" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Pesquisar amigos por nome…"
            className="min-w-0 flex-1 bg-transparent text-sm text-black outline-none placeholder:text-black/40"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Limpar pesquisa"
              onClick={() => setSearchQuery("")}
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-black/10 text-black"
            >
              <X className="size-3" />
            </button>
          )}
        </label>

        <div className="mt-2.5 space-y-1.5 pb-1">
          {filteredPeople.length === 0 ? (
            <p className="rounded-2xl bg-black/[0.04] p-3 text-center text-xs text-black/55">
              {allPeople.length === 0
                ? loadingFriends
                  ? "A carregar os teus amigos…"
                  : "Adiciona amigos na aba Busca primeiro para criar um grupo."
                : "Nenhuma pessoa encontrada com esse nome."}
            </p>
          ) : (
            filteredPeople.map((f) => {
              const checked = selected.has(f.id);
              const label = nicknames[f.id] || f.name;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => toggle(f.id)}
                  className={`pressable flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors ${
                    checked ? "bg-black text-white" : "bg-black/[0.04] text-black"
                  }`}
                >
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold ${
                      checked ? "bg-white/20 text-white" : "bg-black/[0.1] text-black"
                    }`}
                  >
                    {f.avatarUrl ? (
                      <img src={f.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      label.slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{label}</span>
                    {nicknames[f.id] && (
                      <span
                        className={`block truncate text-[11px] ${
                          checked ? "text-white/60" : "text-black/45"
                        }`}
                      >
                        {f.name}
                      </span>
                    )}
                  </span>
                  {checked ? (
                    <Check className="size-4 shrink-0 text-[#4ade80]" />
                  ) : (
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-black/[0.08] text-black/60">
                      <UserPlus className="size-3.5" />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Rodapé fixo */}
      <div className="shrink-0 border-t border-black/[0.06] bg-white px-5 py-3.5">
        <button
          type="button"
          disabled={saving || !name.trim() || selected.size === 0}
          onClick={() => void handleCreate()}
          className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black py-3.5 text-sm font-bold text-white disabled:opacity-40"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Users className="size-4" />}
          Enviar convites e criar grupo
        </button>
      </div>
    </SheetBackdrop>
  );
}

export function GroupSettingsSheet({
  myId,
  conversation,
  friends,
  membersMap,
  nicknames = {},
  onUpdated,
  onLeft,
  onClose,
}: {
  myId: string;
  conversation: ConversationSummary;
  friends: Person[];
  membersMap: Record<string, Person>;
  nicknames?: Record<string, string>;
  onUpdated: () => Promise<void>;
  onLeft: () => void;
  onClose: () => void;
}) {
  const isAdmin = conversation.myRole === "admin" || conversation.createdBy === myId;
  const canEditInfo = isAdmin || conversation.onlyAdminsEdit === false;
  const [title, setTitle] = useState(conversation.title || "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(conversation.avatarUrl ?? null);
  const [onlyAdminsEdit, setOnlyAdminsEdit] = useState(conversation.onlyAdminsEdit !== false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [inviteSearch, setInviteSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const nonMembers = useMemo(() => {
    const base = friends.filter((f) => !conversation.memberIds.includes(f.id));
    const q = normText(inviteSearch.trim());
    if (!q) return base;
    return base.filter((f) => {
      const nick = nicknames[f.id] || "";
      return (
        normText(nick).includes(q) ||
        normText(f.name).includes(q) ||
        normText(f.username || "").includes(q)
      );
    });
  }, [friends, conversation.memberIds, inviteSearch, nicknames]);

  const saveInfo = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      await updateGroupSettings(conversation.id, {
        title: title.trim(),
        avatarUrl,
        ...(isAdmin ? { onlyAdminsEdit } : {}),
      });
      await onUpdated();
      toast.success("Grupo atualizado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível atualizar.");
    } finally {
      setSaving(false);
    }
  };

  const toggleRole = async (memberId: string) => {
    const current = conversation.memberRoles?.[memberId] === "admin" ? "admin" : "member";
    const next = current === "admin" ? "member" : "admin";
    try {
      await setGroupMemberRole(conversation.id, memberId, next);
      await onUpdated();
      toast.success(next === "admin" ? "Promovido a admin." : "Removido de admin.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível alterar o cargo.");
    }
  };

  const kick = async (memberId: string) => {
    try {
      await removeGroupMember(conversation.id, memberId);
      await onUpdated();
      if (memberId === myId) {
        onLeft();
        onClose();
        toast.success("Saíste do grupo.");
      } else {
        toast.success("Membro removido.");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível remover.");
    }
  };

  const invite = async (userId: string) => {
    setAdding(true);
    try {
      await addGroupMembers(myId, conversation.id, title || conversation.title || "Grupo", [userId]);
      await onUpdated();
      toast.success("Convite enviado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível convidar.");
    } finally {
      setAdding(false);
    }
  };

  const handleDeleteGroup = async () => {
    setDeleting(true);
    try {
      await deleteGroupConversation(conversation.id);
      await onUpdated();
      toast.success("Grupo eliminado para todos.");
      onLeft();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível eliminar o grupo.");
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <SheetBackdrop onClose={onClose} fullHeight>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-4">
        <p className="text-lg font-bold text-black">Definições do grupo</p>
        <button
          type="button"
          aria-label="Fechar"
          onClick={onClose}
          className="pressable flex size-8 items-center justify-center rounded-full bg-black/[0.06]"
        >
          <X className="size-4" />
        </button>
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
        style={{ WebkitOverflowScrolling: "touch", touchAction: "pan-y" }}
      >
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!canEditInfo || uploading}
            onClick={() => fileRef.current?.click()}
            className="pressable relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08] ring-1 ring-black/10 disabled:opacity-70"
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : uploading ? (
              <Loader2 className="size-5 animate-spin text-black/60" />
            ) : (
              <Users className="size-6 text-black/55" />
            )}
            {canEditInfo && (
              <span className="absolute bottom-0 right-0 flex size-5 items-center justify-center rounded-full bg-black text-white">
                <Camera className="size-3" />
              </span>
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setUploading(true);
              const url = await uploadGroupImage(myId, f);
              if (url) setAvatarUrl(url);
              setUploading(false);
            }}
          />
          <input
            value={title}
            disabled={!canEditInfo}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            className="min-w-0 flex-1 rounded-2xl bg-black/[0.05] px-4 py-3 text-sm font-semibold text-black outline-none disabled:opacity-70"
          />
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setOnlyAdminsEdit((v) => !v)}
            className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl bg-black/[0.04] px-3.5 py-2.5 text-left"
          >
            <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-black">
              <Shield className="size-4 shrink-0 text-[#16a34a]" />
              Só admins editam nome e foto
            </span>
            <span
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                onlyAdminsEdit ? "bg-[#16a34a]" : "bg-black/20"
              }`}
            >
              <span
                className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${
                  onlyAdminsEdit ? "translate-x-[22px]" : "translate-x-0.5"
                }`}
              />
            </span>
          </button>
        )}

        {canEditInfo && (
          <button
            type="button"
            disabled={saving || !title.trim()}
            onClick={() => void saveInfo()}
            className="pressable mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-black py-2.5 text-sm font-bold text-white disabled:opacity-40"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            Guardar alterações
          </button>
        )}

        <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-black/50">
          Membros ({conversation.memberIds.length})
        </p>
        <div className="mt-2 space-y-1.5">
          {conversation.memberIds.map((uid) => {
            const p = membersMap[uid];
            const memberName = uid === myId ? "Tu" : nicknames[uid] || p?.name || "Utilizador";
            const role =
              conversation.memberRoles?.[uid] || (uid === conversation.createdBy ? "admin" : "member");
            const invStatus = conversation.memberStatuses?.[uid] || "accepted";
            return (
              <div
                key={uid}
                className="flex items-center gap-2.5 rounded-2xl bg-black/[0.04] px-3 py-2"
              >
                <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.1] text-xs font-bold">
                  {p?.avatarUrl ? (
                    <img src={p.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    memberName.slice(0, 2).toUpperCase()
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-black">{memberName}</p>
                  <p className="text-[11px] text-black/50">
                    {role === "admin" ? "Admin" : "Membro"}
                    {invStatus === "pending" ? " · Convite pendente" : ""}
                  </p>
                </div>
                {isAdmin && uid !== myId && (
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      aria-label={role === "admin" ? "Tirar admin" : "Promover a admin"}
                      onClick={() => void toggleRole(uid)}
                      className={`pressable flex size-8 items-center justify-center rounded-full ${
                        role === "admin" ? "bg-[#dcfce7] text-[#166534]" : "bg-black/[0.08] text-black"
                      }`}
                    >
                      <Crown className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Remover membro"
                      onClick={() => void kick(uid)}
                      className="pressable flex size-8 items-center justify-center rounded-full bg-red-50 text-red-600"
                    >
                      <UserMinus className="size-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {isAdmin && friends.some((f) => !conversation.memberIds.includes(f.id)) && (
          <>
            <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-black/50">
              Convidar amigos
            </p>
            <label className="mt-2 flex items-center gap-2 rounded-2xl bg-black/[0.05] px-3.5 py-2">
              <Search className="size-4 shrink-0 text-black/40" />
              <input
                value={inviteSearch}
                onChange={(e) => setInviteSearch(e.target.value)}
                placeholder="Pesquisar amigo para convidar…"
                className="min-w-0 flex-1 bg-transparent text-sm text-black outline-none placeholder:text-black/40"
              />
            </label>
            <div className="mt-2 space-y-1.5">
              {nonMembers.length === 0 ? (
                <p className="rounded-2xl bg-black/[0.04] p-2.5 text-center text-xs text-black/50">
                  Nenhuma pessoa encontrada.
                </p>
              ) : (
                nonMembers.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center gap-2.5 rounded-2xl bg-black/[0.04] px-3 py-2"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-black">
                      {nicknames[f.id] || f.name}
                    </span>
                    <button
                      type="button"
                      disabled={adding}
                      onClick={() => void invite(f.id)}
                      className="pressable flex items-center gap-1 rounded-full bg-black px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <UserPlus className="size-3.5" /> Convidar
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>

      <div className="shrink-0 space-y-2 border-t border-black/[0.06] bg-white px-5 py-3.5">
        {isAdmin && (
          confirmDelete ? (
            <div className="liquid-pop rounded-2xl bg-red-50 p-3 text-center">
              <p className="text-xs font-semibold text-red-700">
                Eliminar este grupo e todas as mensagens para todos os membros?
              </p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="pressable flex-1 rounded-full bg-white py-2 text-xs font-bold text-black shadow-sm"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDeleteGroup()}
                  className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-full bg-red-600 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  Confirmar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-red-600 py-3 text-sm font-bold text-white"
            >
              <Trash2 className="size-4" /> Eliminar grupo para todos
            </button>
          )
        )}
        <button
          type="button"
          onClick={() => void kick(myId)}
          className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-red-50 py-3 text-sm font-bold text-red-600"
        >
          <LogOut className="size-4" /> Sair do grupo
        </button>
      </div>
    </SheetBackdrop>
  );
}
