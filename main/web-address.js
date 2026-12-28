/**
 * Whether an address may be opened outside the application. Addresses can come from online answers, and the operating system
 * opens anything it is given: 'file:' starts programs, 'smb:' and '\\server\share' send the user's login to that server.
 */
exports.isWebAddress = (address) => {
    if (typeof address !== 'string') {
        return false;
    }

    try {
        return ['http:', 'https:'].includes(new URL(address).protocol);
    } catch {
        return false;
    }
};
