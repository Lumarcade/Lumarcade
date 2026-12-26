import { AppShell } from "@mantine/core";
import { createFileRoute, Navigate, Outlet, useLocation } from "@tanstack/react-router";
import { useIsAuthenticatedQuery, usePendingSetup } from "../../api_client/auth";
import { PhoneNotices } from "../../components/common/PhoneNotices";
import { DesktopAppExtras } from "../../components/desktopapp/DesktopAppExtras";
import { LoggedOutHome } from "../../components/gallery/LoggedOutHome";
import { LibraryOfflineBanner } from "../../components/libraryfolders/LibraryOfflineBanner";
import { PhotoDriveNotice } from "../../components/libraryfolders/PhotoDriveNotice";
import shellClasses from "../../components/menubars/AppShellChrome.module.css";
import { FooterMenu } from "../../components/menubars/FooterMenu";
import { SideMenuNarrow } from "../../components/menubars/SideMenuNarrow";
import { TopMenu } from "../../components/menubars/TopMenu";
import { LibraryRefresher } from "../../components/preparation/LibraryRefresher";
import { PrivacyVeilProvider } from "../../components/privacy/PrivacyVeilContext";
import { PrivacyVeilOverlay } from "../../components/privacy/PrivacyVeilOverlay";
import { PrivateDoorGuard } from "../../components/privacy/PrivateDoorGuard";
import { PromptQueueProvider } from "../../components/prompts/PromptQueueProvider";
import { KeyboardShortcuts } from "../../components/shortcuts/KeyboardShortcuts";
import { SpotlightProvider } from "../../components/spotlight";
import { SupportProvider } from "../../components/support/SupportProvider";
import { UploadDropTarget, UploadProgressCard, UploadProvider } from "../../components/upload";
import { WhatsNewProvider } from "../../components/whatsnew/WhatsNewProvider";
import { FOOTER_HEIGHT, LEFT_MENU_WIDTH, RAIL_MENU_WIDTH, TOP_MENU_HEIGHT } from "../../uiConstants";

export const Route = createFileRoute("/_protected")({
  component: AppShellProtected,
});

function AppShellProtected() {
  // A cookie read, known on the first render: the first paint is the app shell or the redirect,
  // never a loading state of its own (#2238).
  const { data: isAuthenticated } = useIsAuthenticatedQuery();
  const location = useLocation();
  const onPhotoPage = location.pathname.startsWith("/photo/");
  const onReelsPage = location.pathname.startsWith("/reels");
  const { step: pendingSetupStep } = usePendingSetup();
  // Keep the query string too, so the login can return to exactly this view.
  const { pathname, search } = window.location;

  if (!isAuthenticated) {
    // The server's address opens the public gallery when the admin opened it to everyone (#434).
    if (pathname === "/") return <LoggedOutHome redirect={pathname + search} />;
    return <Navigate to="/login" search={{ redirect: pathname + search }} replace />;
  }

  if (pendingSetupStep !== null) return <Navigate to="/login" replace />;

  return (
    <PrivacyVeilProvider>
      <PrivateDoorGuard>
        <UploadProvider>
          <LibraryRefresher />
          {/* Here, not in __root: its search queries need a session, and login,
          signup and public pages have none (each fired 401s on load). */}
          <SpotlightProvider />
          {/* One dialog of the prompts below at a time, none opening by itself while files upload. */}
          <PromptQueueProvider>
            <DesktopAppExtras />
            <PhotoDriveNotice />
            {/* The What's new card after an update, and the dialog the account menu opens (#2305). */}
            <WhatsNewProvider>
              {/* The thank-you dialog once the first library is processed, and Rewind around Christmas. */}
              <SupportProvider>
                {/* Files dropped anywhere in the app are uploaded; not on login or public pages. */}
                <UploadDropTarget>
                  {/* The g chords and the ? list (#2037); the account menu opens the list too. */}
                  <KeyboardShortcuts>
                    <AppShell
                      header={{ height: onReelsPage ? 0 : TOP_MENU_HEIGHT }}
                      navbar={{
                        width: { base: RAIL_MENU_WIDTH, md: LEFT_MENU_WIDTH },
                        breakpoint: "sm",
                        collapsed: { mobile: true, desktop: onReelsPage },
                      }}
                      footer={{
                        height:
                          onPhotoPage || onReelsPage
                            ? 0
                            : { base: `calc(${FOOTER_HEIGHT}px + env(safe-area-inset-bottom, 0px))`, sm: 0 },
                      }}
                      transitionDuration={0}
                      classNames={{ header: shellClasses.chrome, navbar: shellClasses.chrome, main: shellClasses.main }}
                    >
                      {!onReelsPage && (
                        <AppShell.Header>
                          <TopMenu />
                        </AppShell.Header>
                      )}
                      {!onReelsPage && (
                        <AppShell.Navbar>
                          <SideMenuNarrow />
                        </AppShell.Navbar>
                      )}
                      <AppShell.Main>
                        {!onReelsPage && <PhoneNotices pathname={location.pathname} />}
                        {/* A disk that is unplugged, over every page: the scan skips that folder and
                        keeps its photos, and this says so instead of leaving a silent gap. */}
                        {!onReelsPage && <LibraryOfflineBanner />}
                        <div className={onReelsPage ? undefined : shellClasses.content}>
                          <Outlet />
                        </div>
                      </AppShell.Main>
                      {/* The footer is the phone navigation. A 0px footer on desktop still
                      drew a 1px border and left its links in the tab order. */}
                      {!onPhotoPage && !onReelsPage && (
                        <AppShell.Footer hiddenFrom="sm">
                          <FooterMenu />
                        </AppShell.Footer>
                      )}
                    </AppShell>
                  </KeyboardShortcuts>
                </UploadDropTarget>
              </SupportProvider>
            </WhatsNewProvider>
          </PromptQueueProvider>
          <UploadProgressCard />
        </UploadProvider>
        <PrivacyVeilOverlay />
      </PrivateDoorGuard>
    </PrivacyVeilProvider>
  );
}
