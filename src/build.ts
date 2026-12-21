declare const __MOGURI_PHONE_VERSION__: string | undefined;

/** This client's package version, stamped by the Vite build. Unbuilt sources, such as the fake gateway's scripts, report `source`. */
export const CLIENT_VERSION: string = typeof __MOGURI_PHONE_VERSION__ === "string" ? __MOGURI_PHONE_VERSION__ : "source";
