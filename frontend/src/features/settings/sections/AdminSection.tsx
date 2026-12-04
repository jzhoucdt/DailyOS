import type { SettingsResult } from '../common';
import type { AuthUser } from '../admin/useCurrentUser';
import { AnnouncementsCard } from '../admin/AnnouncementsCard';
import { InvitesCard } from '../admin/InvitesCard';
import { UsersCard } from '../admin/UsersCard';

/** Embedded admin panel. Only rendered for a signed-in administrator; the server enforces the same rule. */
export function AdminSection({ notify, currentUser }: { notify: SettingsResult; currentUser?: AuthUser }) {
  return (
    <>
      <InvitesCard notify={notify} />
      <UsersCard notify={notify} currentUser={currentUser} />
      <AnnouncementsCard notify={notify} />
    </>
  );
}
