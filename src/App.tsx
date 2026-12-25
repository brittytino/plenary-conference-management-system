import { root } from "@/lib/root";
import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Analytics } from "./components/Analytics";
import { Button } from "./components/ui";
import { SiteLayout } from "./components/SiteLayout";
import { ApiError, useBootQuery } from "./lib/api";
import * as Auth from "./pages/site/Auth";
import { Directory } from "./pages/site/Directory";
import { conference } from "./lib/base";
import { Home } from "./pages/site/Home";
import * as Site from "./pages/site/Pages";
import { Register } from "./pages/site/Register";
import { Schedule } from "./pages/site/Schedule";

const Dashboard = lazy(() => import("./pages/dash/Dashboard"));
const moved = { "/commitee": "/committee", "/cfp": "/call-for-papers", "/registration": "/register", "/program": "/schedule", "/submission": "/call-for-papers", "/awards": "/about" };

export const Spinner = () => <div className="grid min-h-[60vh] place-items-center" role="status"><span className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-a2" /><span className="sr-only">Loading</span></div>;

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash && !pathname.startsWith("/reset")) document.getElementById(hash.slice(1))?.scrollIntoView();
    else scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash]);
  return null;
}

export function App() {
  const { data, error, refetch, isFetching } = useBootQuery();
  const theme = data?.settings.theme;
  useEffect(() => { if (theme) document.documentElement.dataset.theme = theme; }, [theme]);
  if (!data) {
    if (!error) return <Spinner />;
    if (error instanceof ApiError && error.status === 404) return <main className="grid min-h-screen place-items-center p-6 text-center"><div><h1 className="text-3xl font-bold">Conference not found</h1><p className="mb-6 mt-2 text-muted">{error.message}. The link may be old.</p><a className="font-bold underline underline-offset-4" href={`${root}/conferences`}>See all conferences</a></div></main>;
    return (
      <main className="grid min-h-screen place-items-center p-6 text-center">
        <div><h1 className="text-3xl font-bold">The site could not load</h1><p className="mb-6 mt-2 text-muted">{error.message}</p><Button busy={isFetching} onClick={() => refetch()}>Try again</Button></div>
      </main>
    );
  }
  if (data.needsSetup) return <Auth.Setup />;
  return (
    <>
      <ScrollToTop />
      <Analytics />
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/dashboard/*" element={data.me ? <Dashboard /> : <SignInFirst />} />
          <Route path="/conferences" element={<Directory />} />
          {data.site.home === "directory" && !conference && <Route path="/" element={<Directory />} />}
          <Route element={<SiteLayout />}>
            <Route index element={<Home />} />
            <Route path="about" element={<Site.About />} />
            <Route path="speakers" element={<Site.Speakers />} />
            <Route path="schedule" element={<Schedule />} />
            <Route path="call-for-papers" element={<Site.CallForPapers />} />
            <Route path="register" element={<Register />} />
            <Route path="committee" element={<Site.Committee />} />
            <Route path="venue" element={<Site.Venue />} />
            <Route path="news" element={<Site.News />} />
            <Route path="papers" element={<Site.Papers />} />
            <Route path="p/:slug" element={<Site.CustomPage />} />
            <Route path="contact" element={<Site.Contact />} />
            <Route path="verify/:code?" element={<Site.Verify />} />
            <Route path="login" element={<Auth.Login />} />
            <Route path="signin/callback" element={<Auth.Callback />} />
            <Route path="signup" element={<Auth.Signup />} />
            <Route path="forgot" element={<Auth.Forgot />} />
            <Route path="reset" element={<Auth.Reset />} />
            {Object.entries(moved).map(([from, to]) => <Route key={from} path={from} element={<Navigate to={to} replace />} />)}
            <Route path="*" element={<Site.NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
function SignInFirst() {
  const { pathname } = useLocation();
  return <Navigate to={`/login?next=${encodeURIComponent(pathname)}`} replace />;
}
