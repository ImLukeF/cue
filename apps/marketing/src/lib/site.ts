export const SITE_URL = "https://cue.heyparley.app";

export const SOFTWARE_APPLICATION_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Cue",
  description:
    "Cue keeps every coding agent thread in view and handles the merges and deploys, so your time goes into the work.",
  applicationCategory: "DeveloperApplication",
  operatingSystem: ["iOS"],
  url: `${SITE_URL}/`,
  image: `${SITE_URL}/icon.png`,
  publisher: { "@type": "Organization", name: "Cue", url: `${SITE_URL}/` },
} as const;
