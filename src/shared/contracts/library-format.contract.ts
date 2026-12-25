import type { OrganizationScope } from './library-organization.contract'

export const LIBRARY_FORMAT_READ = 'library-format:read'
export const LIBRARY_FORMAT_UPGRADE = 'library-format:upgrade'

/** An outdated library still opens. Some features stay unavailable until its owner agrees to one backed-up upgrade. */
export interface LibraryFormat extends OrganizationScope { outdated: boolean }

/** Asks for the same upgrade again when the owner tries something an older library cannot hold. */
export const LIBRARY_UPGRADE_NEEDED = 'dam:library-upgrade-needed'
