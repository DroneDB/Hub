/**
 * Feature flag constants.
 * These match the properties returned by the /sys/features endpoint.
 */
export const Features = {
    ORGANIZATION_MEMBER_MANAGEMENT: 'organizationMemberManagement',
    USER_MANAGEMENT: 'userManagement',
    // Whether the server takes the e-mail address as well as the user name at sign-in: the login page says so
    EMAIL_SIGN_IN: 'emailSignIn',
    // Whether people can be invited by e-mail address: the People page, and Invite in the Members window
    INVITATIONS: 'invitations',
    // Whether an owner can set a brand of their own (the Branding page)
    BRANDING: 'branding',
    // On a custom subdomain of a customer: the brand of the customer, else null
    SITE: 'site',
    // On a custom subdomain: the origin of the main address of the installation
    MAIN_ADDRESS: 'mainAddress',
    // The domain of the custom subdomains, such as 'dronedb.app'; null without them
    SITE_DOMAIN: 'siteDomain',
    // Who may add a member by user name: 'managers' (whoever manages the members) or 'administrators' (of the server)
    ADD_MEMBER_BY_NAME: 'addMemberByName',
    // Whether the server sends e-mail: hide or disable what needs it when false
    EMAIL_ENABLED: 'emailEnabled',
    // Whether this server checks for new Registry releases: the update indicator and settings need it
    UPDATE_CHECK_ENABLED: 'updateCheckEnabled',
    // Anonymous fingerprint of the installation: lets the DroneDB site confirm a URL belongs to it
    INSTANCE_HASH: 'instanceHash',
    PASSWORD_POLICY: 'passwordPolicy',
    DATASET_THUMBNAIL_CANDIDATES: 'datasetThumbnailCandidates',
    MAX_EXPORT_SIZE_BYTES: 'maxExportSizeBytes',
    DISABLE_ANONYMOUS_BULK_DOWNLOADS: 'disableAnonymousBulkDownloads',
    BULK_DOWNLOAD_ASYNC_THRESHOLD_BYTES: 'bulkDownloadAsyncThresholdBytes',
    // What libddb does with each entry type, and the archives the server extracts
    ENTRY_TYPES: 'entryTypes',
    ARCHIVE_EXTENSIONS: 'archiveExtensions',
    // The heavy tools the server runs (id, title, hidden, disabled): a feature that needs one is offered only when it is listed
    TASK_TOOLS: 'taskTools',
    // The input rules the Hub checks before submit (slug, e-mail, entry names, ...): libs/nameRules.js and libs/slug.js read them
    INPUT_RULES: 'inputRules',
    // The longest side, in pixels, of a WCS GetCoverage output: the Share dialog sizes its sample with it
    MAX_WCS_COVERAGE_SIZE_PIXELS: 'maxWcsCoverageSizePixels',
    // The role names the server depends on (admin, deactivated): libs/roles.js reads them
    SYSTEM_ROLES: 'systemRoles',
    // Whether the server applies the per-user storage quota (EnableStorageLimiter): a quota is set in Edit User only when it does
    STORAGE_LIMITER: 'storageLimiter',
    // Whether the signed-in user may use the processing nodes of their organizations and their own tokens (the part of the answer that needs no organization)
    USER_NODES_ENABLED: 'userNodesEnabled'
};
