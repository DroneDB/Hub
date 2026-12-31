/**
 * What the account of the signed-in user may do: `reg.account`, from the `account` member of `GET /users/me`,
 * `{ service, team, branding, guest, ownsOrganizations }`. It is null when nobody is signed in and with a Registry that
 * does not say: nothing is hidden then.
 */
export default class AccountService {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
        /** @type {{ service: boolean, team: boolean, branding: boolean, guest: boolean, ownsOrganizations: boolean } | null} */
        this.value = null;
        // Bumped by each read and each clear: an answer of an earlier one is dropped
        this._reads = 0;
    }

    /** Reads the account of the session as it is now. A failure keeps what was read before for this session. */
    async load() {
        const read = ++this._reads;
        if (!this.registry.isLoggedIn()) {
            this.value = null;
            return this.value;
        }
        try {
            const me = await this.registry.currentUser();
            if (read === this._reads) this.value = me?.account ?? null;
        } catch (e) {
            console.warn('Cannot read your account:', e);
        }
        return this.value;
    }

    clear() {
        this._reads++;
        this.value = null;
    }
}
