/* Who can do what across the CMS and Pace HQ.

   Every login lives in the `users` collection. `accountType` splits them:
   - admin:  edits the public site in /admin and owns Pace HQ (sees and changes everything there)
   - team:   Pace HQ only, with whatever their HQ role allows. Locked out of /admin and the site content.
   - client: the client portal (/portal) only, for the one client it is linked to (src/lib/hq-portal.ts).
             Never an admin, never a Pace HQ user: every /hq page, API, upload and Claude connection refuses it.
   Accounts made before the field existed have no value and count as admin. */

type MaybeUser = { collection?: string; accountType?: string | null } | null | undefined

const LIMITED = ['team', 'client']

export const isAdminUser = (user: MaybeUser) =>
  Boolean(user && user.collection === 'users' && !LIMITED.includes(String(user.accountType ?? '')))

export const isHqUser = (user: MaybeUser) => Boolean(user && user.collection === 'users' && user.accountType !== 'client')

export const isClientUser = (user: MaybeUser) => Boolean(user && user.collection === 'users' && user.accountType === 'client')

/** Access function for site content: only admin accounts. */
export const adminOnly = ({ req }: { req: { user?: unknown } }) => isAdminUser(req.user as MaybeUser)
