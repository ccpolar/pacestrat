import type { CollectionConfig } from 'payload'

import { imageSlot, validHref } from '../fields'
import { adminOnly, isAdminUser, isClientUser, isHqUser } from '../lib/access'
import { adminOrigin, breakpoints, revalidateDelete, revalidateDoc } from '../lib/payload-shared'

// Site content is edited by admin accounts only. Team accounts (Pace HQ only)
// are signed in too, so a plain "logged in" check would let them in.
const loggedIn = adminOnly

export const Projects: CollectionConfig = {
  slug: 'projects',
  labels: { singular: 'Project', plural: 'Projects' },
  // Drag-and-drop ordering in the list view; the site shows projects in this order.
  orderable: true,
  admin: {
    group: 'Site',
    useAsTitle: 'title',
    defaultColumns: ['title', 'category', 'year', 'showOnSite'],
    description: 'The project grid in the Work section. Drag rows to change the order.',
    livePreview: {
      url: ({ req, data }) => `${adminOrigin(req)}/preview?collection=projects&id=${data?.id ?? ''}#work`,
      breakpoints,
    },
  },
  access: { read: loggedIn, create: loggedIn, update: loggedIn, delete: loggedIn },
  versions: { drafts: true, maxPerDoc: 25 },
  hooks: {
    afterChange: [revalidateDoc],
    afterDelete: [revalidateDelete],
    beforeValidate: [
      // Slug from the title when left empty; it becomes the card's #project-<slug> anchor.
      ({ data }) => {
        if (data && !data.slug && data.title) {
          data.slug = String(data.title).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-')
        }
        return data
      },
    ],
  },
  fields: [
    { name: 'title', type: 'text', required: true },
    {
      type: 'row',
      fields: [
        { name: 'category', type: 'text', admin: { width: '60%', placeholder: 'Brand identity · Website' } },
        { name: 'year', type: 'text', admin: { width: '40%', placeholder: '2026' } },
      ],
    },
    imageSlot('image', 'Cover image', 'Cropped to 4:3.'),
    {
      name: 'href',
      label: 'Link',
      type: 'text',
      validate: validHref,
      defaultValue: '#work',
      admin: { description: 'Case study URL, or #work to stay on the page.' },
    },
    {
      name: 'showOnSite',
      label: 'Show on site',
      type: 'checkbox',
      defaultValue: true,
      admin: { position: 'sidebar', components: { Cell: '@/components/admin/VisibilityCell#VisibilityCell' } },
    },
    {
      name: 'slug',
      type: 'text',
      unique: true,
      index: true,
      admin: { position: 'sidebar', description: 'Filled from the title if left empty.' },
    },
  ],
}

export const Media: CollectionConfig = {
  slug: 'media',
  labels: { singular: 'Image', plural: 'Media' },
  admin: { group: 'Settings', description: 'Every image used on the site.' },
  // Files are public (they're on the page); editing is not.
  access: { read: () => true, create: loggedIn, update: loggedIn, delete: loggedIn },
  upload: {
    staticDir: 'media',
    mimeTypes: ['image/*'],
    // Variants only: the original upload is left untouched, so the social
    // share image stays a PNG (several platforms still reject WebP) and SVG
    // logos stay vector. The page picks a variant per device via srcset and
    // falls back to the original where no variant exists.
    imageSizes: [
      { name: 'sm', width: 640, withoutEnlargement: true, formatOptions: { format: 'webp', options: { quality: 74 } } },
      { name: 'md', width: 1280, withoutEnlargement: true, formatOptions: { format: 'webp', options: { quality: 72 } } },
      { name: 'lg', width: 1920, withoutEnlargement: true, formatOptions: { format: 'webp', options: { quality: 70 } } },
      { name: 'xl', width: 2560, withoutEnlargement: true, formatOptions: { format: 'webp', options: { quality: 68 } } },
    ],
  },
  hooks: { afterChange: [revalidateDoc], afterDelete: [revalidateDelete] },
  fields: [
    {
      name: 'alt',
      label: 'Alt text',
      type: 'text',
      required: true,
      admin: {
        description:
          'Describe the image as you would to someone who cannot see it. Read aloud by screen readers.',
      },
    },
  ],
}

type AccessArgs = { req: { user?: unknown } }
const self = ({ req }: AccessArgs) => {
  const u = req.user as { id?: number | string } | undefined
  if (isAdminUser(req.user as never)) return true
  return u?.id != null ? { id: { equals: u.id } } : false
}

export const Users: CollectionConfig = {
  slug: 'users',
  // Logins last 30 days; Pace HQ renews them while it's open (refresh-token), so people stay signed in.
  auth: { tokenExpiration: 60 * 60 * 24 * 30 },
  admin: {
    group: 'Settings',
    useAsTitle: 'name',
    defaultColumns: ['name', 'email', 'accountType', 'role'],
    description: 'Logins for /admin, Pace HQ (/hq) and the client portal (/portal). Team accounts get Pace HQ only; client accounts get their own client portal only.',
  },
  // Team accounts can see and update their own account (name, password) and
  // nothing else. Only admins reach /admin, create or remove logins.
  access: {
    admin: adminOnly,
    read: self,
    update: self,
    create: adminOnly,
    delete: adminOnly,
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    {
      name: 'accountType',
      label: 'Account type',
      type: 'select',
      required: true,
      // New logins default to the safer one. Accounts made before this field
      // existed were set to admin by the migration.
      defaultValue: 'team',
      options: [
        { label: 'Admin: edits the site and owns Pace HQ', value: 'admin' },
        { label: 'Team: Pace HQ only', value: 'team' },
        { label: 'Client: their own client portal only (made in Pace HQ)', value: 'client' },
      ],
      access: { create: adminOnly, update: adminOnly },
      admin: { position: 'sidebar' },
    },
    { name: 'role', type: 'text', defaultValue: 'Admin account', admin: { description: 'Shown under your name in the sidebar.' } },
    { name: 'avatar', type: 'upload', relationTo: 'media' },
  ],
}

/* ---------- Pace HQ (/hq) ----------
   The HQ app stores everything as JSON documents at "collection/id" paths
   (team/jordan, clients/nightshift, ...). It reads and writes them only through
   the /hq/api routes, which check HQ roles on the server, so the REST API for
   this collection is closed to everyone. See hq/CURSOR.md. */
const nobody = () => false

export const HqDocs: CollectionConfig = {
  slug: 'hq-docs',
  labels: { singular: 'HQ document', plural: 'HQ documents' },
  admin: { hidden: true, useAsTitle: 'path' },
  access: { read: nobody, create: nobody, update: nobody, delete: nobody },
  fields: [
    { name: 'path', type: 'text', required: true, unique: true, index: true },
    { name: 'col', type: 'text', required: true, index: true },
    { name: 'data', type: 'json', required: true },
  ],
}

/** The uploads on the Assets list of the client a portal login is linked to (portal/<user id>, see src/lib/hq-portal.ts). */
async function portalFileWhere(payload: import('payload').Payload, uid: number | string) {
  const one = async (path: string) => ((await payload.find({ collection: 'hq-docs', where: { path: { equals: path } }, limit: 1, depth: 0, overrideAccess: true })).docs[0] as { data?: Record<string, unknown> } | undefined)?.data
  const cid = (await one('portal/' + String(uid)))?.cid
  if (typeof cid !== 'string' || !cid) return false
  const assets = (await one('clients/' + cid))?.assets
  const ids = (Array.isArray(assets) ? assets : []).map(a => (a && typeof a === 'object' ? String((a as { assetId?: unknown }).assetId ?? '') : '')).filter(x => /^\d+$|^[\w-]{1,64}$/.test(x))
  return ids.length ? { id: { in: ids } } : false
}

/* Files uploaded inside Pace HQ: profile photos and client assets. Private:
   only signed-in accounts can open them, unlike site Media. */
export const HqFiles: CollectionConfig = {
  slug: 'hq-files',
  labels: { singular: 'HQ file', plural: 'HQ files' },
  admin: { group: 'Pace HQ', description: 'Photos and client assets uploaded in Pace HQ. Only signed-in accounts can open them.' },
  access: {
    // A client portal login may open only the files on its own client's Assets list.
    read: async ({ req }) => (isHqUser(req.user as never) ? true : isClientUser(req.user as never) ? portalFileWhere(req.payload, (req.user as { id: number | string }).id) : false),
    create: ({ req }) => isHqUser(req.user as never),
    update: adminOnly,
    delete: ({ req }) => isHqUser(req.user as never),
  },
  upload: { staticDir: 'media/hq' },
  fields: [],
}
