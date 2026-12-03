import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { useRouter } from "../stores/router";
import { sessionStore } from "../stores/session";
import { authService } from "../features/auth/auth-service";
import { t, type Language } from "../lib/i18n";
import type { Session, User } from "../types/auth";
import { Avatar, Button, Card, ConfirmDialog, EmptyState } from "../components/ui/primitives";
import SettingsPage from "../features/settings/SettingsPage";
import NotificationsPage from "../features/notifications/NotificationsPage";
import UsersPage from "../features/users/UsersPage";
import UserProfilePage from "../features/users/UserProfilePage";
import RolesPage from "../features/roles/RolesPage";
import AuthorsPage from "../features/authors/AuthorsPage";
import CategoriesPage from "../features/categories/CategoriesPage";
import MediaPage from "../features/media/MediaPage";
import ArticlesPage from "../features/articles/ArticlesPage";
import ArticleEditor from "../features/articles/ArticleEditor";
import HomepagePage from "../features/homepage/HomepagePage";
import MenusPage from "../features/menus/MenusPage";
import DashboardPage from "../features/dashboard/DashboardPage";
import SearchPage from "../features/search/SearchPage";
import SystemToolsPage from "../features/system/SystemToolsPage";
import PagesPage from "../features/pages/PagesPage";
import { Activity, Bell, ChevronDown, FileText, Folder, Gauge, Image, Languages, LayoutDashboard, LogOut, Menu, Moon, Shield, Sun, Users, X, Settings, ListTree, UserRound } from "../components/ui/icons";

type Theme = "light" | "dark" | "system";
const nav = [
  ["dashboard", "/dashboard", LayoutDashboard], ["users", "/users", Users], ["roles", "/roles", Shield], ["permissions", "/permissions", Shield], ["authors", "/authors", UserRound], ["categories", "/categories", Folder], ["media", "/media", Image], ["articles", "/articles", FileText], ["pages", "/pages", FileText], ["homepage", "/homepage", LayoutDashboard], ["menus", "/menus", ListTree], ["settings", "/settings", Settings], ["system", "/system", Gauge], ["notifications", "/notifications", Bell], ["notificationTemplates", "/notification-templates", Bell], ["notificationPreferences", "/notification-preferences", Bell], ["auditLogs", "/audit-logs", Activity], ["profile", "/profile", UserRound],
] as const;
const routeKeys = { dashboard: "dashboard", users: "users", roles: "roles", permissions: "permissions", authors: "authors", categories: "categories", media: "media", articles: "articles", homepage: "homepage", menus: "menus", settings: "settings", notifications: "notifications", "audit-logs": "auditLogs", profile: "profile" } as const;
const specialLabels: Record<string, string> = { search: "Global search", system: "System Tools", pages: "Pages", "notification-templates": "Notification templates", "notification-preferences": "Notification preferences" };

export default function App() {
  const { path, navigate } = useRouter();
  const [language, setLanguage] = useState<Language>("en");
  const [theme, setTheme] = useState<Theme>("system");
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const copy = useMemo(() => t(language), [language]);
  const pathParts = path.split("?")[0]!.split("/").filter(Boolean);
  const route = pathParts.at(-1) ?? "dashboard";
  const userProfileId = pathParts[0] === "users" && pathParts.length === 2 ? pathParts[1] : null;
  const roleDetailId = pathParts[0] === "roles" && pathParts.length === 2 && pathParts[1] !== "matrix" ? pathParts[1] : null;
  const isRoleMatrix = pathParts[0] === "roles" && pathParts[1] === "matrix";
  const authorDetailId = pathParts[0] === "authors" && pathParts.length === 2 ? pathParts[1] : null;
  const categoryDetailId = pathParts[0] === "categories" && pathParts.length === 2 ? pathParts[1] : null;
  const mediaDetailId = pathParts[0] === "media" && pathParts.length === 2 ? pathParts[1] : null;
  const articleId = pathParts[0] === "articles" && pathParts.length === 2 && pathParts[1] !== "new" ? pathParts[1] : null;
  const isNewArticle = pathParts[0] === "articles" && pathParts[1] === "new";
  const isLogin = route === "login";

  useEffect(() => {
    const savedLanguage = localStorage.getItem("mutho.newsroom.language");
    if (savedLanguage === "en" || savedLanguage === "bn") setLanguage(savedLanguage);
    const savedTheme = localStorage.getItem("mutho.newsroom.theme");
    if (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") setTheme(savedTheme);
    const session = sessionStore.read();
    if (session?.refreshToken) {
      void authService.restore().then((restored) => { setUser(restored?.user ?? null); setReady(true); });
    } else { setUser(null); setReady(true); }
    const expired = () => { setUser(null); navigate("/login", true); };
    window.addEventListener("newsroom:session-expired", expired);
    return () => window.removeEventListener("newsroom:session-expired", expired);
  }, [navigate]);
  useEffect(() => { document.documentElement.lang = language; document.title = t(language).brand; localStorage.setItem("mutho.newsroom.language", language); }, [language]);
  useEffect(() => {
    localStorage.setItem("mutho.newsroom.theme", theme);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const updateTheme = () => {
      const dark = theme === "dark" || (theme === "system" && media.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    updateTheme();
    media.addEventListener("change", updateTheme);
    return () => media.removeEventListener("change", updateTheme);
  }, [theme]);
  useEffect(() => { if (!ready) return; if (!user && !isLogin) navigate("/login", true); if (user && isLogin) navigate("/dashboard", true); }, [ready, user, isLogin, navigate]);

  if (!ready || (!user && !isLogin)) return <main className="auth-loading" aria-label={copy.loading}><span className="spinner"/></main>;
  if (isLogin) return <LoginPage copy={copy} onLogin={(session) => { setUser(session.user); navigate("/dashboard", true); }} />;
  if (!user) return null;
  const selectedKey = route as keyof typeof routeKeys;
  const pageTitle = route === "homepage" ? "Homepage Builder" : userProfileId ? "User profile" : authorDetailId ? "Author profile" : categoryDetailId ? "Category" : mediaDetailId ? "Media details" : articleId || isNewArticle ? "Article editor" : specialLabels[route] ?? (route in routeKeys ? copy[routeKeys[selectedKey] as keyof typeof copy] : route === "401" ? copy.unauthorizedTitle : route === "403" ? copy.forbiddenTitle : route === "404" ? copy.notFoundTitle : route === "500" ? copy.serverErrorTitle : copy.notFoundTitle);
  const errorText = route === "401" ? copy.unauthorizedDescription : route === "403" ? copy.forbiddenDescription : route === "500" ? copy.serverErrorDescription : copy.notFoundDescription;
  const isError = ["401", "403", "404", "500"].includes(route) || (!(route in routeKeys) && !(route in specialLabels) && !userProfileId && !authorDetailId && !categoryDetailId && !mediaDetailId && !articleId && !isNewArticle);
  async function confirmLogout() { await authService.logout(); setUser(null); setLogoutOpen(false); navigate("/login", true); }
  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
      <div className="brand"><span className="brand-mark">M</span><span>{copy.brand}</span><Button className="mobile-close" aria-label={copy.close} onClick={() => setMobileOpen(false)}><X size={19}/></Button></div>
      <p className="nav-caption">{copy.navigation}</p>
      <nav aria-label={copy.navigation}>{nav.filter(([key]) => key !== "users" || user.permissions.includes("user.view")).filter(([key]) => key !== "roles" || user.permissions.includes("role.view")).filter(([key]) => key !== "permissions" || user.permissions.includes("permission.view")).filter(([key]) => key !== "authors" || user.permissions.includes("author.view")).filter(([key]) => key !== "categories" || user.permissions.includes("category.view")).filter(([key]) => key !== "media" || user.permissions.includes("media.view")).filter(([key]) => key !== "articles" || user.permissions.includes("article.view")).filter(([key]) => key !== "pages" || user.permissions.includes("settings.view")).filter(([key]) => key !== "homepage" || user.permissions.includes("settings.view")).filter(([key]) => key !== "menus" || user.permissions.includes("settings.view")).filter(([key]) => key !== "system" || user.permissions.includes("settings.manage")).map(([key, href, Icon]) => <a key={href} href={href} className={`nav-link ${route === href.slice(1) || (href === "/users" && Boolean(userProfileId)) || (href === "/roles" && (Boolean(roleDetailId) || isRoleMatrix)) || (href === "/authors" && Boolean(authorDetailId)) || (href === "/categories" && Boolean(categoryDetailId)) || (href === "/media" && Boolean(mediaDetailId)) || (href === "/articles" && (Boolean(articleId) || isNewArticle)) ? "active" : ""}`} onClick={(event) => { event.preventDefault(); navigate(href); setMobileOpen(false); }}><Icon size={18}/><span>{key === "notificationTemplates" ? "Templates" : key === "notificationPreferences" ? "Preferences" : key === "notifications" ? "Notifications" : key === "homepage" ? "Homepage" : key === "pages" ? "Pages" : key === "system" ? "System Tools" : copy[key]}</span></a>)}</nav>
      <div className="sidebar-bottom"><button className="nav-link logout-link" onClick={() => setLogoutOpen(true)}><LogOut size={18}/><span>{copy.logout}</span></button><div className="sidebar-user"><Avatar name={user.username}/><span><b>{user.username}</b><small>{user.roles.map((r) => r.name).join(", ") || copy.user}</small></span></div></div>
    </aside>
    {mobileOpen && <button className="mobile-scrim" aria-label={copy.close} onClick={() => setMobileOpen(false)}/>}
    <section className="main-column"><header className="topbar"><div className="top-left"><Button className="menu-toggle" aria-label={copy.toggleMenu} onClick={() => setMobileOpen(true)}><Menu size={20}/></Button><div className="breadcrumb">{copy.overview}<span>/</span><b>{pageTitle}</b></div></div><div className="top-actions">
      <form className="global-search" role="search" onSubmit={(event) => { event.preventDefault(); const input = event.currentTarget.elements.namedItem("q") as HTMLInputElement; navigate(`/search?q=${encodeURIComponent(input.value.trim())}`); }}><input name="q" aria-label="Global search" placeholder="Search…" defaultValue={route === "search" ? new URLSearchParams(typeof window === "undefined" ? "" : window.location.search).get("q") ?? "" : ""}/><button type="submit" aria-label="Search">⌕</button></form>
      <label className="select-control" aria-label={copy.language}><Languages size={16}/><select value={language} onChange={(e) => setLanguage(e.target.value as Language)}><option value="en">{copy.languageEnglish}</option><option value="bn">{copy.languageBengali}</option></select></label>
      <label className="select-control theme-select" aria-label={copy.theme}>{theme === "dark" ? <Moon size={16}/> : <Sun size={16}/>}<select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}><option value="light">{copy.light}</option><option value="dark">{copy.dark}</option><option value="system">{copy.system}</option></select></label>
      <div className="relative-control"><Button className="icon-button" aria-label={copy.notifications} onClick={() => setNoticeOpen(!noticeOpen)}><Bell size={18}/><i/></Button>{noticeOpen && <div className="popover"><b>{copy.notifications}</b><p>{copy.notificationPlaceholder}</p></div>}</div>
      <div className="relative-control"><Button className="profile-trigger" aria-label={copy.accountMenu} onClick={() => setProfileOpen(!profileOpen)}><Avatar name={user.username}/><span className="profile-label"><b>{user.username}</b><small>{user.roles.map((role) => role.name).join(", ") || copy.user}</small></span><ChevronDown size={15}/></Button>{profileOpen && <div className="popover profile-popover"><span className="muted">{copy.currentUser}</span><b>{user.email}</b><span className="muted">{copy.currentRoles}</span><span>{user.roles.map((r) => r.name).join(", ") || copy.user}</span><a href="/profile" onClick={(e) => { e.preventDefault(); navigate("/profile"); setProfileOpen(false); }}>{copy.profile}</a><button onClick={() => { setLogoutOpen(true); setProfileOpen(false); }}>{copy.logout}</button></div>}</div>
    </div></header><main className="content">{route === "search" ? <SearchPage initialQuery={typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("q") ?? ""}/> : route === "pages" ? user.permissions.includes("settings.view") ? <PagesPage user={user}/> : <EmptyState title="Access denied" description="Pages requires settings.view permission."/> : route === "system" ? user.permissions.includes("settings.manage") ? <SystemToolsPage/> : <EmptyState title="Access denied" description="System Tools requires settings.manage permission."/> : route === "dashboard" ? <DashboardPage user={user} navigate={navigate}/> : userProfileId ? <UserProfilePage userId={userProfileId} currentUser={user} onBack={() => navigate("/users")} onDeleted={() => navigate("/users")}/> : route === "users" ? <UsersPage currentUser={user} onOpenUser={(id) => navigate(`/users/${id}`)}/> : pathParts[0] === "roles" ? <RolesPage user={user} roleId={roleDetailId ?? undefined} mode={isRoleMatrix ? "matrix" : roleDetailId ? "detail" : "list"} onOpen={(id) => navigate(id === "matrix" ? "/roles/matrix" : `/roles/${id}`)} onBack={() => navigate("/roles")}/> : pathParts[0] === "authors" ? <AuthorsPage currentUser={user} authorId={authorDetailId ?? undefined} onOpen={(id) => navigate(`/authors/${id}`)} onBack={() => navigate("/authors")}/> : pathParts[0] === "categories" ? <CategoriesPage currentUser={user} categoryId={categoryDetailId ?? undefined} onOpen={(id) => navigate(`/categories/${id}`)} onBack={() => navigate("/categories")}/> : pathParts[0] === "media" ? <MediaPage currentUser={user} mediaId={mediaDetailId ?? undefined} onOpen={(id) => navigate(`/media/${id}`)} onBack={() => navigate("/media")}/> : pathParts[0] === "articles" ? articleId || isNewArticle ? <ArticleEditor key={articleId ?? "new"} currentUser={user} articleId={articleId ?? undefined} isNew={isNewArticle} onBack={() => navigate("/articles")} onOpen={(id) => navigate(`/articles/${id}`)}/> : <ArticlesPage currentUser={user} onNew={() => navigate("/articles/new")} onOpen={(id) => navigate(`/articles/${id}`)}/> : route === "homepage" ? <HomepagePage user={user}/> : route === "menus" ? <MenusPage user={user}/> : route === "settings" ? <><div className="page-heading"><div><h1>{pageTitle}</h1><p>Manage platform configuration.</p></div></div><SettingsPage/></> : ["notifications", "notification-templates", "notification-preferences"].includes(route) ? <NotificationsPage mode={route as "notifications" | "notification-templates" | "notification-preferences"}/> : <div className="page-heading"><div><h1>{pageTitle}</h1><p>{copy.comingSoon}</p></div>{isError ? <EmptyState title={pageTitle} description={errorText}/>: <Card className="placeholder-card"><EmptyState title={copy.emptyTitle} description={copy.emptyDescription}/></Card>}</div>}</main>
    </section><ConfirmDialog open={logoutOpen} title={copy.logout} description={copy.logoutConfirm} confirm={copy.logout} cancel={copy.cancel} onConfirm={() => void confirmLogout()} onClose={() => setLogoutOpen(false)}/>
  </div>;
}

function LoginPage({ copy, onLogin }: { copy: ReturnType<typeof t>; onLogin: (session: Session) => void }) {
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState(""); const [loading, setLoading] = useState(false);
  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) { event.preventDefault(); setLoading(true); setError(""); try { onLogin(await authService.login(email, password)); } catch { setError(copy.authError); } finally { setLoading(false); } }
  return <main className="login-layout"><div className="login-brand"><span className="brand-mark">M</span><span>{copy.brand}</span></div><section className="login-card"><div className="login-icon"><LayoutDashboard size={24}/></div><h1>{copy.welcome}</h1><p>{copy.subtitle}</p><form onSubmit={(event) => void submit(event)}><label>{copy.email}<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)}/></label><label>{copy.password}<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)}/></label>{error && <div className="form-error" role="alert">{error}</div>}<Button className="button-primary login-submit" type="submit" disabled={loading}>{loading ? copy.loading : copy.signIn}</Button></form></section><small className="login-footer">{copy.copyright}</small></main>;
}
