import { apiBase } from "@/lib/queryClient";
import { useState, useEffect, useRef, useCallback, createElement } from "react";
import { Link } from "wouter";
import { useAuth } from "@/lib/auth";
import Navbar from "@/components/Navbar";
import { Heart, MessageCircle, Share2, Plus, X, Send, Image as ImageIcon, Video, Loader2, Trash2, RotateCcw, Box } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import TranslatedText from "@/components/TranslatedText";
import "@google/model-viewer"; // registra <model-viewer> en cargas directas de /social

/* ─── Types ──────────────────────────────────────────────────────────────── */
interface Post {
  id: string;
  username: string;
  caption: string | null;
  media_url: string | null;
  media_type: "image" | "video" | "360_image" | "360_video" | "3d_model";
  likes_count: number;
  comments_count: number;
  created_at: string;
  avatar_url: string | null;
}
interface Comment {
  id: string;
  username: string;
  content: string;
  created_at: string;
  avatar_url: string | null;
}

/* ─── Helpers ─────────────────────────────────────────────────────────────── */
function timeAgo(iso: string) {
  // Ensure the timestamp is treated as UTC if it doesn't specify a timezone
  const dateStr = iso.endsWith("Z") ? iso : `${iso}Z`;
  const diff = (Date.now() - new Date(dateStr).getTime()) / 1000;
  
  if (diff < 0) return "ahora"; // Handle minor clock skews
  if (diff < 60) return "ahora";
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function Avatar({ username, src, size = 36 }: { username: string; src?: string | null; size?: number }) {
  const initials = username.slice(0, 2).toUpperCase();
  return src ? (
    <img src={src} alt={username} className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} />
  ) : (
    <div
      className="rounded-full flex items-center justify-center shrink-0 font-bold text-xs text-black"
      style={{
        width: size,
        height: size,
        background: `hsl(${username.charCodeAt(0) * 15 % 360}, 70%, 60%)`,
        fontSize: size * 0.35,
      }}
    >
      {initials}
    </div>
  );
}

/* ─── PostCard ────────────────────────────────────────────────────────────── */
function PostCard({ post, currentUser, onDelete }: { post: Post; currentUser: string | null; onDelete: (id: string) => void }) {
  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(post.likes_count);
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [newComment, setNewComment] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const { toast } = useToast();

  // Check if current user liked this post
  useEffect(() => {
    if (!currentUser) return;
    fetch(`${apiBase}/api/social/posts/${post.id}/likes/check?username=${encodeURIComponent(currentUser)}`)
      .then(r => r.json())
      .then(d => setLiked(d.liked))
      .catch(() => {});
  }, [post.id, currentUser]);

  const handleLike = async () => {
    if (!currentUser) return;
    const wasLiked = liked;
    setLiked(!wasLiked);
    setLikes(l => wasLiked ? l - 1 : l + 1);
    try {
      const method = wasLiked ? "DELETE" : "POST";
      const token = typeof window !== "undefined" ? localStorage.getItem("auth_token") : null;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      await fetch(`${apiBase}/api/social/posts/${post.id}/like`, {
        method,
        headers,
        credentials: "include",
        body: JSON.stringify({ username: currentUser }),
      });
    } catch {
      setLiked(wasLiked);
      setLikes(l => wasLiked ? l + 1 : l - 1);
    }
  };

  const loadComments = async () => {
    setLoadingComments(true);
    try {
      const r = await fetch(`${apiBase}/api/social/posts/${post.id}/comments`);
      const d = await r.json();
      setComments(d.comments || []);
    } finally {
      setLoadingComments(false);
    }
  };

  const toggleComments = () => {
    if (!showComments) loadComments();
    setShowComments(s => !s);
  };

  const postComment = async () => {
    if (!currentUser || !newComment.trim()) return;
    setPostingComment(true);
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("auth_token") : null;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const r = await fetch(`${apiBase}/api/social/posts/${post.id}/comments`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({ username: currentUser, content: newComment.trim() }),
      });
      if (r.ok) {
        setNewComment("");
        loadComments();
      }
    } finally {
      setPostingComment(false);
    }
  };

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({ title: `@${post.username} en VIANova`, text: post.caption || "", url: window.location.href });
    } else {
      navigator.clipboard.writeText(window.location.href);
      toast({ title: "Link copiado al portapapeles" });
    }
  };

  const handleDelete = async () => {
    if (!currentUser || currentUser !== post.username) return;
    const token = typeof window !== "undefined" ? localStorage.getItem("auth_token") : null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    await fetch(`${apiBase}/api/social/posts/${post.id}`, {
      method: "DELETE",
      headers,
      credentials: "include",
      body: JSON.stringify({ username: currentUser }),
    });
    onDelete(post.id);
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      className="bg-transparent border-b border-border/40 pb-6 mb-6 last:border-0"
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-5 py-4">
        <Avatar username={post.username} src={post.avatar_url} size={42} />
        <div className="flex-1 min-w-0">
          <Link href={`/u/${encodeURIComponent(post.username)}`} className="font-bold text-sm text-foreground leading-tight hover:text-primary transition-colors">
            @{post.username}
          </Link>
          <p className="text-xs text-muted-foreground">{timeAgo(post.created_at)}</p>
        </div>
        {currentUser === post.username && (
          <button
            onClick={handleDelete}
            aria-label="Eliminar publicación"
            className="p-1.5 text-muted-foreground hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Caption */}
      {post.caption && (
        <p className="px-5 pb-3 text-sm leading-relaxed text-foreground/90"><TranslatedText text={post.caption} /></p>
      )}

      {/* Media */}
      {post.media_url && (
        <div className="relative mx-3 sm:mx-5 overflow-hidden rounded-[16px] shadow-lg">
          {post.media_type === "3d_model" ? (
            <div className="aspect-[4/3] max-h-[520px] min-h-[240px] w-full bg-black sm:aspect-video">
              {createElement("model-viewer" as any, {
                src: post.media_url,
                "camera-controls": true,
                "auto-rotate": true,
                style: { width: "100%", height: "100%", display: "block" },
              })}
            </div>
          ) : post.media_type.includes("video") ? (
            <video
              src={post.media_url}
              className="w-full max-h-[600px] object-cover"
              controls
              playsInline
              preload="metadata"
            />
          ) : (
            <img
              src={post.media_url}
              alt={post.caption || "post"}
              className="w-full max-h-[600px] object-cover"
              loading="lazy"
            />
          )}
          {post.media_type === "360_image" && (
            <span className="absolute top-2 right-2 bg-black/70 text-white text-[10px] font-bold px-2 py-1 rounded-full flex items-center gap-1">
              <RotateCcw className="h-3 w-3" /> 360°
            </span>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center gap-1 px-4 py-3 border-t border-white/5">
        <button
          onClick={handleLike}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all select-none ${
            liked ? "text-red-400 bg-red-400/10" : "text-muted-foreground hover:text-red-400 hover:bg-red-400/10"
          }`}
        >
          <Heart className={`h-4 w-4 transition-transform ${liked ? "fill-red-400 scale-110" : ""}`} />
          <span>{likes}</span>
        </button>

        <button
          onClick={toggleComments}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-primary hover:bg-primary/10 transition-all"
        >
          <MessageCircle className="h-4 w-4" />
          <span>{post.comments_count}</span>
        </button>

        <button
          onClick={handleShare}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-blue-400 hover:bg-blue-400/10 transition-all"
        >
          <Share2 className="h-4 w-4" />
        </button>
      </div>

      {/* Comments Section */}
      <AnimatePresence>
        {showComments && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-t border-white/5"
          >
            <div className="px-5 py-4 space-y-3 max-h-72 overflow-y-auto">
              {loadingComments ? (
                <div className="flex justify-center py-4">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                </div>
              ) : comments.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-2">Sé el primero en comentar</p>
              ) : (
                comments.map(c => (
                  <div key={c.id} className="flex gap-2.5">
                    <Avatar username={c.username} src={c.avatar_url} size={28} />
                    <div className="bg-secondary/30 rounded-xl px-3 py-2 flex-1">
                      <p className="text-xs font-bold text-primary mb-0.5">@{c.username}</p>
                      <p className="text-sm text-foreground/90">{c.content}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
            {currentUser && (
              <div className="px-5 pb-4 flex gap-2">
                <input
                  type="text"
                  value={newComment}
                  onChange={e => setNewComment(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && !e.shiftKey && postComment()}
                  placeholder="Escribe un comentario…"
                  className="flex-1 bg-secondary/30 border border-white/10 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-primary/50 placeholder:text-muted-foreground/50"
                />
                <button
                  onClick={postComment}
                  disabled={postingComment || !newComment.trim()}
                  className="p-2 bg-primary text-black rounded-xl hover:bg-primary/80 transition-colors disabled:opacity-50"
                >
                  {postingComment ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

/* ─── CreatePostModal ─────────────────────────────────────────────────────── */
function CreatePostModal({ onClose, onCreated, username }: { onClose: () => void; onCreated: (p: Post) => void; username: string }) {
  const [caption, setCaption] = useState("");
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<"image" | "video" | "360_image" | "3d_model">("image");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const pickFile = (type: "image" | "video" | "360_image" | "3d_model") => {
    setMediaType(type);
    if (fileRef.current) {
      fileRef.current.accept =
        type === "video" ? "video/mp4,video/webm"
        : type === "3d_model" ? ".glb,.gltf,model/gltf-binary"
        : "image/jpeg,image/png,image/webp";
      fileRef.current.click();
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const max = mediaType === "video" ? 50 : mediaType === "3d_model" ? 25 : 10;
    if (f.size > max * 1024 * 1024) {
      toast({ title: "Archivo demasiado grande", description: `Máximo ${max} MB para este formato.`, variant: "destructive" });
      return;
    }
    setMediaFile(f);
    const url = URL.createObjectURL(f);
    setMediaPreview(url);
  };

  const submit = async () => {
    if (!caption.trim() && !mediaFile) return;
    setLoading(true);
    try {
      let uploadedUrl = null;
      if (mediaFile) {
        const uploadForm = new FormData();
        uploadForm.append("file", mediaFile);
        uploadForm.append("category", "social");
        uploadForm.append("userId", username);
        const token = typeof window !== "undefined" ? localStorage.getItem("auth_token") : null;
        const uploadHeaders: Record<string, string> = {};
        if (token) uploadHeaders["Authorization"] = `Bearer ${token}`;
        const uploadRes = await fetch(apiBase + "/api/upload", { method: "POST", body: uploadForm, headers: uploadHeaders, credentials: "include" });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) throw new Error(uploadData.message || "Failed to upload file");
        uploadedUrl = uploadData.url;
      }

      const postBody = {
        content: caption.trim(),
        mediaUrl: uploadedUrl,
        mediaType: mediaType
      };

      const token = typeof window !== "undefined" ? localStorage.getItem("auth_token") : null;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const r = await fetch(apiBase + "/api/social/posts", { 
        method: "POST", 
        headers,
        credentials: "include",
        body: JSON.stringify(postBody) 
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message);
      
      // Remapear al formato frontend esperado
      const frontendPost = {
        id: d.id,
        username: username,
        caption: d.content,
        media_url: d.mediaUrl,
        media_type: d.mediaType,
        likes_count: 0,
        comments_count: 0,
        created_at: d.createdAt,
        avatar_url: null
      };

      onCreated(frontendPost);
      toast({ title: "¡Publicado! 🎉" });
      onClose();
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !loading) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="z-[100] flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-card p-0 text-foreground sm:rounded-2xl [&>button]:min-h-8 [&>button]:min-w-8">
        <DialogTitle className="border-b border-border px-5 py-5 text-xl font-bold tracking-tight">Nueva publicación</DialogTitle>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-5">
          <Textarea
            value={caption}
            onChange={e => setCaption(e.target.value)}
            aria-label="Texto de la publicación" placeholder="¿Qué lugar recomiendas y por qué?"
            className="min-h-[112px] bg-secondary/20 border-border rounded-xl resize-none focus:border-primary/50"
          />

          {mediaPreview && (
            <div className="relative rounded-xl overflow-hidden">
              {mediaType === "video" ? (
                <video src={mediaPreview} className="w-full max-h-64 object-cover" controls />
              ) : mediaType === "3d_model" ? (
                <div className="w-full h-64 bg-black">
                  {createElement("model-viewer" as any, {
                    src: mediaPreview,
                    "camera-controls": true,
                    "auto-rotate": true,
                    style: { width: "100%", height: "100%" },
                  })}
                </div>
              ) : (
                <img src={mediaPreview} alt="preview" className="w-full max-h-64 object-cover" />
              )}
              <button
                onClick={() => { setMediaFile(null); setMediaPreview(null); }}
                aria-label="Quitar archivo" className="absolute top-2 right-2 p-1 bg-black/60 rounded-full hover:bg-black/80 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <button
              onClick={() => pickFile("image")}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-secondary transition-colors"
            >
              <ImageIcon className="h-4 w-4" /> Foto
            </button>
            <button
              onClick={() => pickFile("video")}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-secondary transition-colors"
            >
              <Video className="h-4 w-4" /> Video
            </button>
            <button
              onClick={() => pickFile("360_image")}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-secondary transition-colors"
            >
              <RotateCcw className="h-4 w-4" /> 360°
            </button>
            <button
              onClick={() => pickFile("3d_model")}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-secondary transition-colors"
            >
              <Box className="h-4 w-4" /> 3D
            </button>
            <input ref={fileRef} type="file" className="hidden" onChange={onFileChange} />
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-border p-4">
          <Button
            id="submit-post-btn"
            onClick={submit}
            disabled={loading || (!caption.trim() && !mediaFile)}
            className="h-12 w-full bg-primary text-primary-foreground font-bold rounded-xl hover:bg-primary/90"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Publicar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Main Social Feed Page ───────────────────────────────────────────────── */
export default function SocialFeed() {
  const { user } = useAuth();
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const loaderRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const hasMoreRef = useRef(true);
  const userRef = useRef<string | undefined>(user?.username);

  useEffect(() => { userRef.current = user?.username; }, [user?.username]);

  const fetchFeed = useCallback(async (reset = false) => {
    // Un cambio de cuenta o un reintento invalida la petición en curso: su
    // respuesta ya no pertenece al feed que se va a mostrar.
    if (reset) {
      abortRef.current?.abort();
      loadingRef.current = false;
    }
    if (loadingRef.current) return;
    if (!reset && !hasMoreRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "20" });
      if (userRef.current) params.set("username", userRef.current);
      if (!reset && cursorRef.current) params.set("before", cursorRef.current);

      const r = await fetch(`${apiBase}/api/social/posts?${params.toString()}`, {
        credentials: 'include',
        signal: controller.signal,
      });
      if (r.status === 401) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
      if (!r.ok) throw new Error(`El servidor respondió ${r.status}.`);
      const data = await r.json();
      if (controller.signal.aborted) return;

      if (!Array.isArray(data)) throw new Error("La respuesta del feed no se pudo interpretar.");

      // Soportar campos camelCase (alias) Y snake_case (directo de BD)
      const mappedPosts: Post[] = data.map((p: any) => ({
        id: p.id,
        username: p.authorUsername ?? p.username ?? 'Anónimo',
        caption: p.content ?? p.caption ?? '',
        media_url: p.mediaUrl ?? p.media_url ?? null,
        media_type: p.mediaType ?? p.media_type ?? 'image',
        likes_count: p.likesCount ?? p.likes_count ?? p.likes?.length ?? 0,
        comments_count: p.commentsCount ?? p.comments_count ?? p.comments?.length ?? 0,
        created_at: p.createdAt ?? p.created_at ?? new Date().toISOString(),
        avatar_url: p.authorAvatar ?? p.avatar_url ?? null,
      }));

      if (mappedPosts.length > 0) {
        cursorRef.current = mappedPosts[mappedPosts.length - 1].created_at;
      }
      const more = mappedPosts.length === 20;
      hasMoreRef.current = more;
      setHasMore(more);
      setPosts(prev => reset ? mappedPosts : [...prev, ...mappedPosts]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "No hubo respuesta del servidor.");
      hasMoreRef.current = false;
      setHasMore(false);
    } finally {
      if (!controller.signal.aborted) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  // Initial load (and refresh when the session changes)
  useEffect(() => {
    cursorRef.current = null;
    hasMoreRef.current = true;
    setHasMore(true);
    setPosts([]);
    setError(null);
    fetchFeed(true);
    return () => {
      abortRef.current?.abort();
      loadingRef.current = false;
    };
  }, [user?.username, fetchFeed, reloadKey]);

  // Infinite scroll via IntersectionObserver
  useEffect(() => {
    if (!loaderRef.current) return;
    const obs = new IntersectionObserver(
      entries => { if (entries[0].isIntersecting && hasMore && !loading) fetchFeed(); },
      { threshold: 0.1 }
    );
    obs.observe(loaderRef.current);
    return () => obs.disconnect();
  }, [fetchFeed, hasMore, loading]);

  const handleDelete = (id: string) => setPosts(p => p.filter(post => post.id !== id));

  const handleCreated = (post: Post) => setPosts(p => [post, ...p]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Navbar />

      <main className="mx-auto max-w-2xl px-4 pb-32">
        <header className="mb-6 border-b border-border pb-5 pt-8 sm:pt-12">
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-heading text-3xl font-bold tracking-tight sm:text-4xl">ViaSocial</h1>
            {user ? <Button id="create-post-fab" className="h-11 shrink-0 gap-1.5 rounded-xl px-4 font-semibold"
              onClick={() => setShowCreate(true)} aria-haspopup="dialog">
              <Plus className="size-5" aria-hidden />Publicar
            </Button> : <Link href="/login" className="py-3 text-sm font-semibold text-primary-ink">Iniciar sesión</Link>}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Historias y recomendaciones de viajeros en Colombia</p>
        </header>
        <div className="space-y-5">
        <AnimatePresence mode="popLayout">
          {posts.map(post => (
            <PostCard
              key={post.id}
              post={post}
              currentUser={user?.username ?? null}
              onDelete={handleDelete}
            />
          ))}
        </AnimatePresence>

        {/* Loader sentinel */}
        <div ref={loaderRef} className="py-8 flex justify-center">
          {loading && (
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              Cargando más...
            </div>
          )}
          {!hasMore && !error && posts.length > 0 && (
            <p className="text-xs text-muted-foreground">Estás al día</p>
          )}
          {!loading && error && (
            <div role="alert" className="text-center py-10 space-y-3 rounded-2xl border border-dashed border-destructive/40 bg-secondary/10">
              <p className="font-semibold text-lg">No pudimos cargar las publicaciones</p>
              <p className="text-muted-foreground text-sm">{error} Inténtalo de nuevo en unos segundos.</p>
              <Button variant="outline" size="sm" onClick={() => setReloadKey((value) => value + 1)}>
                Reintentar
              </Button>
            </div>
          )}
          {!loading && !error && posts.length === 0 && (
            <div className="text-center py-16 space-y-3">
              <ImageIcon aria-hidden className="mx-auto size-9 text-primary-ink" />
              <p className="font-semibold text-lg">Aún no hay publicaciones</p>
              <p className="text-muted-foreground text-sm">Comparte tu experiencia de viaje con la comunidad.</p>
            </div>
          )}
        </div>
      </div>

      </main>

      {/* Create Modal */}
      <AnimatePresence>
        {showCreate && user && (
          <CreatePostModal
            username={user.username}
            onClose={() => setShowCreate(false)}
            onCreated={handleCreated}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
