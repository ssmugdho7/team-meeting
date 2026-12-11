# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately with GitHub's **Security → Report a vulnerability** form on this repository (private vulnerability
reporting). Include:

- what you found and where (file, route or page),
- the steps to reproduce it, and the version or commit you tested,
- the impact you expect.

You should get an acknowledgement within a few working days. Please give the maintainers a reasonable time to fix the
problem before you disclose it publicly.

## Supported versions

Only the latest commit on the default branch receives security fixes. Pull the latest code and re-check your install
after each update (see "Upgrading" in [INSTALL.md](INSTALL.md)).

## Hardening your own deployment

The checklist in [INSTALL.md](INSTALL.md#g-security-checklist) covers the things that are your responsibility on a live
site: keeping `config.php` and credential files out of git and outside the web root, serving the site over HTTPS only,
and replacing every example value.
