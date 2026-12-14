import { apiBase } from "@/lib/queryClient";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useLocation } from "wouter";
import Navbar from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Building2, Car, Utensils, TentTree, Save, MapPin, Image as ImageIcon, Camera, Languages, Calendar as CalendarIcon, Settings, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { motion } from "framer-motion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ProviderCalendar from "@/components/ProviderCalendar";

export default function ProviderDashboard() {
  const { user, isAuthenticated, loading } = useAuth();
  const [_, setLocation] = useLocation();
  const { toast } = useToast();

  const [name, setName] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [contact, setContact] = useState<string>('');
  const [locationText, setLocationText] = useState<string>('');
  const [locationLat, setLocationLat] = useState<string>('');
  const [locationLng, setLocationLng] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [services, setServices] = useState<any[]>([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [servicesReloadKey, setServicesReloadKey] = useState(0);

  const categoryFromRole = (role?: string) => {
    switch (role) {
      case 'hotel': return 'hotel';
      case 'restaurant': return 'restaurant';
      case 'recreation': return 'recreation';
      case 'taxi': return 'transport';
      case 'translator': return 'translator';
      default: return 'recreation';
    }
  };

  useEffect(() => {
    if (!user?.username) return;
    const controller = new AbortController();
    // Al cambiar de cuenta no se muestran las publicaciones del proveedor anterior.
    setServices([]);
    setServicesError(null);
    setServicesLoading(true);
    (async () => {
      try {
        const res = await fetch(`${apiBase}/api/services/provider/${encodeURIComponent(user.username)}`, {
          credentials: 'include',
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar tus servicios');
        if (controller.signal.aborted) return;
        setServices(Array.isArray(data.services) ? data.services : []);
      } catch (e: any) {
        if (controller.signal.aborted) return;
        setServicesError(e?.message || 'No se pudieron cargar tus servicios');
      } finally {
        if (!controller.signal.aborted) setServicesLoading(false);
      }
    })();
    return () => controller.abort();
  }, [user?.username, servicesReloadKey]);

  const isBlockedRole = !isAuthenticated || !user || user.role === 'traveler' || user.role === 'admin';

  useEffect(() => {
    if (!loading && isBlockedRole) setLocation(user?.role === "admin" ? "/admin" : "/");
  }, [loading, isBlockedRole, user?.role, setLocation]);

  if (isBlockedRole) return null;

  const getRoleIcon = () => {
    switch (user?.role) {
      case 'hotel': return <Building2 className="h-6 w-6 text-purple-400" />;
      case 'restaurant': return <Utensils className="h-6 w-6 text-orange-400" />;
      case 'recreation': return <TentTree className="h-6 w-6 text-green-400" />;
      case 'taxi': return <Car className="h-6 w-6 text-yellow-400" />;
      case 'translator': return <Languages className="h-6 w-6 text-teal-400" />;
      default: return null;
    }
  };

  const getRoleTitle = () => {
    switch (user?.role) {
      case 'hotel': return 'Panel de alojamiento';
      case 'restaurant': return 'Mi restaurante';
      case 'recreation': return 'Mis experiencias';
      case 'taxi': return 'Perfil de Conductor';
      case 'translator': return 'Panel de Traductor';
      default: return 'Panel de Control';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (!user?.username) throw new Error('Usuario no autenticado');
      if (services.some(s => s.name.trim().toLowerCase() === name.trim().toLowerCase())) {
        toast({ title: 'Publicación Duplicada', description: 'Ya tienes un servicio publicado con este mismo nombre.', variant: 'destructive' });
        return;
      }
      const body = {
        providerUsername: user.username,
        category: categoryFromRole(user.role),
        name,
        description,
        imageUrl,
        locationLat,
        locationLng,
      };
      const res = await fetch(apiBase + '/api/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar el servicio');
      toast({ title: 'Servicio publicado', description: 'Tu servicio ahora es visible en ViaNova.' });
      setServices(prev => [data.service, ...prev]);
    } catch (e: any) {
      toast({ title: 'Error', description: e.message || 'No se pudo guardar el servicio', variant: 'destructive' });
    }
  };

  return (
    <div className="min-h-screen bg-background relative overflow-hidden font-sans text-foreground">
      <Navbar />
      
      <motion.main 
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="container mx-auto px-4 pt-8 pb-32 max-w-6xl relative z-10"
      >
        <header className="mb-6">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary-ink [&_svg]:size-5 [&_svg]:text-current">{getRoleIcon()} Mi empresa</p>
          <h1 className="font-heading text-3xl font-bold tracking-tight sm:text-4xl">{getRoleTitle()}</h1>
        </header>
        <Tabs defaultValue="profile" className="w-full">
          <TabsList className="mb-8 flex h-auto justify-start gap-6 rounded-none border-b border-border bg-transparent p-0">
            {([["profile", "Publicaciones", Settings], ["calendar", "Disponibilidad", CalendarIcon]] as const).map(([key, label, Icon]) =>
              <TabsTrigger key={key} value={key} className="min-h-12 flex-none gap-2 rounded-none border-0 border-b-2 border-transparent px-0 text-muted-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
                <Icon className="size-4" />{label}
              </TabsTrigger>
            )}
          </TabsList>
          <TabsContent value="profile" className="mt-0">
            <div className="grid items-start gap-10 lg:grid-cols-[1.45fr_1fr]">
              {/* Profile Info Form */}
              <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.2 }}
                className="min-w-0"
              >
                <h2 className="mb-4 text-xl font-semibold tracking-tight">Nueva publicación</h2>
                <form onSubmit={handleSave} className="space-y-5">
                      {/* Image Upload Banner */}
                      <button type="button" aria-label="Elegir foto principal" className="w-full relative rounded-2xl overflow-hidden bg-secondary/30 border-2 border-dashed border-border/50 group h-48 sm:h-64 flex flex-col items-center justify-center transition-all hover:border-primary/50 cursor-pointer"
                           onClick={() => {
                             const input = document.createElement('input');
                             input.type = 'file';
                             input.accept = 'image/jpeg,image/png';
                             input.onchange = async () => {
                               if (!input.files || input.files.length === 0) return;
                               const file = input.files[0];
                               const reader = new FileReader();
                               reader.onload = (ev) => {
                                 setImageUrl(ev.target?.result as string);
                                 toast({ title: '¡Imagen adjuntada!', description: 'Se guardará en la base de datos al publicar.' });
                               };
                               reader.readAsDataURL(file);
                             };
                             input.click();
                           }}
                      >
                        {imageUrl ? (
                          <>
                            <img src={imageUrl} alt="preview" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
                            <div className="absolute inset-0 bg-black/40 group-hover:bg-black/60 transition-colors" />
                            <div className="relative z-10 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center text-white">
                               <Camera className="w-10 h-10 mb-2" />
                               <span className="font-semibold px-4 py-2">Cambiar Imagen</span>
                            </div>
                          </>
                        ) : (
                          <div className="flex flex-col items-center gap-3 text-muted-foreground group-hover:text-foreground transition-colors">
                            <div className="text-primary-ink">
                              <ImageIcon className="h-8 w-8" />
                            </div>
                            <span className="font-medium text-lg">Subir foto principal</span>
                            <span className="text-xs">JPG o PNG · Formato horizontal 16:9</span>
                          </div>
                        )}
                      </button>
                      <div className="grid gap-5 sm:grid-cols-2">
                        <div className="grid min-w-0 gap-2 sm:col-span-2">
                          <Label htmlFor="name" className="text-sm font-semibold">Nombre del servicio</Label>
                          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} className="bg-background/50 h-12 rounded-lg border-border/50 text-lg focus:ring-primary/50 transition-all font-medium" />
                        </div>
                        
                        <div className="grid min-w-0 gap-2 sm:col-span-2">
                          <Label htmlFor="description" className="text-sm font-semibold">Descripción</Label>
                          <Textarea 
                            id="description" 
                            className="min-h-[140px] bg-background/50 rounded-xl border-border/50 text-base focus:ring-primary/50 transition-all resize-none p-4" 
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Describe qué hace único a tu servicio..."
                          />
                        </div>

                        <div className="grid min-w-0 gap-2">
                          <Label htmlFor="contact" className="text-sm font-semibold">Teléfono / WhatsApp</Label>
                          <Input id="contact" type="tel" value={contact} onChange={(e) => setContact(e.target.value)} className="bg-background/50 h-12 rounded-lg border-border/50" />
                        </div>
                        
                        <div className="grid min-w-0 gap-2">
                          <Label htmlFor="location" className="text-sm font-semibold">Dirección</Label>
                          <div className="relative">
                            <Input id="location" value={locationText} onChange={(e) => setLocationText(e.target.value)} className="pl-12 bg-background/50 h-12 rounded-lg border-border/50 text-base" />
                            <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-primary" />
                          </div>
                        </div>

                        <div className="grid min-w-0 gap-2">
                          <Label htmlFor="lat" className="text-sm font-semibold">Latitud (GPS)</Label>
                          <Input id="lat" value={locationLat} onChange={(e) => setLocationLat(e.target.value)} className="bg-background/50 h-12 rounded-xl border-border/50 font-mono text-sm" />
                        </div>
                        <div className="grid min-w-0 gap-2">
                          <Label htmlFor="lng" className="text-sm font-semibold">Longitud (GPS)</Label>
                          <Input id="lng" value={locationLng} onChange={(e) => setLocationLng(e.target.value)} className="bg-background/50 h-12 rounded-xl border-border/50 font-mono text-sm" />
                        </div>
                      </div>
                  <Button type="submit" className="h-12 w-full gap-2 rounded-xl px-6 sm:w-auto"><Save className="size-4" />Guardar y publicar</Button>
                </form>
              </motion.div>
              <section className="min-w-0 border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
                <h2 className="mb-4 text-xl font-semibold tracking-tight">Mis publicaciones</h2>
                    {servicesLoading ? (
                      <div className="flex items-center justify-center gap-2 py-12 text-base text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin text-primary" /> Cargando tus publicaciones...
                      </div>
                    ) : servicesError ? (
                      <div role="alert" className="text-center py-10 bg-background/30 rounded-2xl border border-dashed border-destructive/40">
                        <p className="text-base font-semibold">No pudimos cargar tus publicaciones</p>
                        <p className="mt-1 text-sm text-muted-foreground">{servicesError} Inténtalo de nuevo en unos segundos.</p>
                        <Button variant="outline" size="sm" className="mt-4" onClick={() => setServicesReloadKey((value) => value + 1)}>
                          Reintentar
                        </Button>
                      </div>
                    ) : services.length === 0 ? (
                      <div className="border-y border-border py-6 text-sm leading-relaxed text-muted-foreground">
                        Tu primera publicación aparecerá aquí cuando la guardes.
                      </div>
                    ) : (
                      <div className="divide-y divide-border">
                        {services.map((s) => (
                          <div key={s.id} className="flex items-center py-4 [overflow-wrap:anywhere]">
                            <div className="flex items-center gap-4">
                              {s.imageUrl ? (
                                <img src={s.imageUrl} alt={s.name} className="h-16 w-16 rounded-xl object-cover border border-border/40 shadow-md group-hover:scale-110 transition-transform" />
                              ) : (
                                <div className="h-16 w-16 rounded-xl bg-secondary flex items-center justify-center border border-border/50">
                                   <ImageIcon className="w-6 h-6 text-muted-foreground/40" />
                                </div>
                              )}
                              <div>
                                <div className="font-bold text-lg text-foreground group-hover:text-primary transition-colors">{s.name}</div>
                                <div className="text-sm font-medium text-muted-foreground mt-0.5">{s.category} • {s.rating || '-'} ★</div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
              </section>
            </div>
          </TabsContent>

          <TabsContent value="calendar" className="mt-0">
            <ProviderCalendar services={services} />
          </TabsContent>
        </Tabs>
      </motion.main>
    </div>
  );
}
