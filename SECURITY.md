# Reporting a security vulnerability

Please [submit a private vulnerability report](https://github.com/CarlHakim/open-deskmate/security/advisories/new). If you cannot use GitHub private reporting, email [opendeskmate@renewai.nl](mailto:opendeskmate@renewai.nl) with the subject “OpenDeskMate security report”. Keep sensitive details out of public issues, discussions and pull requests.

Report suspected credential exposure, access to another workspace, unexpected command execution, a permission bypass or a connector disclosing private data. For an ordinary bug with no security impact, use [Issues](https://github.com/CarlHakim/open-deskmate/issues/new/choose).

## What to include

- OpenDeskMate version, installation type and Windows version.
- Affected component, relevant permission settings and the expected boundary.
- Minimal steps using synthetic data in a workspace or account you control.
- Observed impact, any known workaround and a way to contact you.

Remove secrets, private conversations, personal data and identifying paths. Avoid sending full profiles, databases, credential files or live access tokens. If credentials have been exposed, revoke or rotate them through the provider.

## What happens next

The maintainer reviews the report privately, may ask for clarification, and coordinates a fix and disclosure with the reporter. Please allow time to investigate before publishing details. Include your preferred attribution or request anonymity.

Include the affected release even if you are using an older version. Mention whether you reproduced the problem on the latest Windows build if it was safe to check. You do not need to reproduce a potentially harmful action to report it.
