# WORKFLOW §7.5 backlog — consolidated record (GOV-35)

Status: **open until TV1 records the Codex review below.** Replaces the per-PR §7.5 records of GOV-08..GOV-34 (TV1 2026-12-11: Q1 A, Q2 A).

## Why one record

From 2026-12-11 TV1 is the only person working on PlanWise, so no peer review is possible. Each PR below was merged without a peer review, `ACCEPT` or `WAIVE_PEER_REVIEW`; WORKFLOW §7.5 asks for S (merge commit), D (base before merge) and M (expected merge result), and option (a): build/pgTest on S plus a Codex review of `git diff M S`. TV1 chose option (a) for all of them (no revert: every change has shipped in v1.0.0–v1.2.0).

## Result (checked by Claude 2026-12-11, develop ba63b53)

- 63 PRs (43 checked 2026-12-11 on develop ba63b53; #190–#202 added the same day, #203–#208 and #210 on 2026-12-12; #209, release 1.3.0 to `main`, is left to the release record). For every one: `tree(S) == M`, so **`git diff M S` is empty**, and all CI checks passed on H.
- M = tree(H) when D is an ancestor of H (54 PRs); otherwise M = `git merge-tree --write-tree D H` (9 PRs: #51, #67, #94, #98, #99, #201, #205, #206, #207), because CI then ran on H and not on the merged tree; those were built on S separately (table).
- Reviews: none, except one COMMENTED review on an old head of #48.
- The empty diff proves only that the merge added or lost nothing. **It is not a review of the PR content.**

## Table

SHAs shortened to 10 characters; the full SHAs are in the script below.

| PR | GOV | Merged (by) | S | D | H | M | M from | Areas | CI on H | Build evidence on S | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| #43 | GOV-08 | 2026-11-28 (kiet232k6, squash) | fcf791954a | 6d59f3aa9f | 94a4a063fe | a111c56743 | tree(H) | .claude, CLAUDE.md, docs | pass (4) | build/pgTest on tree(S) passed (GOV-08 record, 2026-11) |  |
| #44 | GOV-09 | 2026-11-28 (kiet232k6, squash) | 4b7e602cb5 | fcf791954a | 646a8e84c3 | 99ac6f36a9 | tree(H) | docs | pass (4) | docs only |  |
| #45 | GOV-10 | 2026-11-28 (kiet232k6, squash) | 56d4364c25 | 4b7e602cb5 | 424a27db45 | 97440909f3 | tree(H) | docs | pass (4) | docs only |  |
| #46 | GOV-11 | 2026-11-28 (kiet232k6, squash) | cdea36fe96 | 56d4364c25 | d004266f37 | 4436051cb5 | tree(H) | docs | pass (4) | docs only |  |
| #47 | GOV-12 | 2026-11-28 (kiet232k6, squash) | f6f602d4a0 | cdea36fe96 | 2be2430b37 | 3ef6e59dc1 | tree(H) | docs | pass (4) | docs only |  |
| #48 | GOV-13 | 2026-11-28 (kiet232k6, squash) | 5d03acb787 | f6f602d4a0 | 8e7db4b2f3 | f1e6b1933d | tree(H) | backend, docs, frontend | pass (4) | CI build/test/pg on H, tree(H) == tree(S) | 1 COMMENTED review by kietit2k6 on the old head 7323c47 |
| #49 | GOV-14 | 2026-11-28 (kietit2k6, squash) | 0df1ec91f4 | 5d03acb787 | 43f85004fe | af64b27032 | tree(H) | backend, docs | pass (4) | CI on H; local `build pgTest` on the #50 sync tree (GOV-14 record) |  |
| #50 | GOV-15 | 2026-11-28 (kietit2k6, squash) | 4b444920a0 | 0df1ec91f4 | f40acbdc92 | 68440f63c8 | tree(H) | backend, docs | pass (4) | CI run 46131614046 checked out M (tree == tree(S)); local build/pgTest on `git archive 4b44492` (GOV-15 record) |  |
| #51 | GOV-16 | 2026-11-28 (kietit2k6, squash) | 1a91375e6d | 4b444920a0 | 2887f7697b | a3e531f92d | merge-tree(D, H) | frontend | pass (4) | local build/pgTest + frontend checks on `git archive 1a91375`, 2026-11-28 (GOV-16 record) |  |
| #67 | GOV-17 | 2026-11-28 (kietit2k6, squash) | dfd951fe90 | ba40b6df1a | c690ecad6d | 292fe5ebdf | merge-tree(D, H) | backend, docs | pass (4) | Claude 2026-12-11 on S (temp worktree): `build pgTest` H2 404/0, pg 180/0 |  |
| #68 | GOV-18 | 2026-11-28 (kietit2k6, squash) | ba40b6df1a | 6ed79fe29f | d344079193 | 3779072565 | tree(H) | docs | pass (4) | docs only |  |
| #69 | GOV-20 | 2026-11-29 (kietit2k6, squash) | fe15ab742d | 64f44abcfa | 91d3e57b55 | 2911bb219e | tree(H) | backend, docs | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #70 | GOV-19 | 2026-11-29 (kietit2k6, squash) | 64f44abcfa | dfd951fe90 | 930b5b29cf | 84ac4ee1c2 | tree(H) | docs | pass (4) | docs only |  |
| #71 | GOV-21 | 2026-11-29 (kietit2k6, squash) | d9d23667c8 | fe15ab742d | 061ee333de | e589590a79 | tree(H) | backend, docs, frontend | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #72 | GOV-22 | 2026-11-29 (kietit2k6, squash) | 896e347434 | d9d23667c8 | 53a0e3d7e1 | 6b5f7c2981 | tree(H) | backend, docs | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #73 | GOV-23 | 2026-11-29 (kietit2k6, squash) | ce36d260e7 | 896e347434 | 3e996a09e8 | 7e7c00aed1 | tree(H) | docs | pass (4) | docs only |  |
| #75 | GOV-24 | 2026-11-29 (kietit2k6, squash) | aa98eb94cb | ce36d260e7 | d810a4ebdb | 050d2f6386 | tree(H) | docs | pass (4) | docs only |  |
| #91 | GOV-25 | 2026-11-29 (kietit2k6, squash) | 96bc4c80c2 | e95f29f28d | a46f56fb52 | 2052ae6870 | tree(H) | backend, docs, frontend | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #93 | GOV-26 | 2026-11-29 (kietit2k6, squash) | 38d1b23a85 | 96bc4c80c2 | 085f6bbfab | 3eff49689e | tree(H) | backend, docs | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #94 | GOV-27 | 2026-11-29 (kietit2k6, squash) | 8b3c097937 | 38d1b23a85 | a572d51f35 | 30ce2feefc | merge-tree(D, H) | docs, frontend | pass (4) | Claude 2026-12-11 on S (temp worktree): FE npm ci, lint, build, check:api-client 100/100 |  |
| #95 | GOV-28 | 2026-11-30 (kietit2k6, squash) | af2841b7af | 8b3c097937 | c3e675c056 | 28726b6d8c | tree(H) | backend, docs | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #97 | GOV-29 | 2026-11-30 (kietit2k6, squash) | a713e0d5d5 | 7d4353968f | 789e2e5d7d | 7b3eec2ae9 | tree(H) | docs, frontend | pass (4) | CI build/test/pg on H, tree(H) == tree(S) |  |
| #98 | GOV-30 | 2026-11-30 (kietit2k6, squash) | 60f12a02b1 | a713e0d5d5 | a76a9ba0ee | d550559e35 | merge-tree(D, H) | backend, docs, frontend | pass (4) | Claude 2026-12-11 on S (temp worktree): `build pgTest` H2 625/0, pg 198/0; FE npm ci, lint, build |  |
| #99 | GOV-31 | 2026-11-30 (kietit2k6, squash) | e75819455f | 60f12a02b1 | 7b7b9c0ca2 | 1f42521b4f | merge-tree(D, H) | .github | pass (4) | `.github` only: nothing to build |  |
| #100 | GOV-32 | 2026-11-30 (kietit2k6, squash) | 6d2d10a545 | e8af5e9e88 | 4df8a535ff | 22ffa72faf | tree(H) | docs | pass (4) | docs only |  |
| #133 | GOV-33 | 2026-12-03 (kietit2k6, merge commit) | 0c00c4ddcf | 7f07a60c1d | 14bf4028e5 | 92533a0982 | tree(H) | .gitignore, FRONTEND_REDESIGN_PLAN.md, backend, docs, frontend | pass (4) | CI build/test/pg on H, tree(H) == tree(S) | merge commit; no Issue PW / Task ID |
| #173 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 1b767b317f | 68062698b4 | 6f73a6e14f | 01f9fb47db | tree(H) | frontend | pass (5) | FE lint, build, check:theme, check:api-client on the head tree (UI-UX-AUDIT) | title not Conventional Commits |
| #174 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 4fc0cd7422 | 1b767b317f | 184a0673a2 | 6d1f2e58fb | tree(H) | frontend | pass (5) | FE lint, build, check:theme, check:api-client on the head tree (UI-UX-AUDIT) |  |
| #175 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 9af3544814 | 4fc0cd7422 | b3bb0ab06f | 392d8de263 | tree(H) | frontend | pass (5) | FE lint, build, check:theme 18/18, check:api-client 238/238 (UI-UX-AUDIT) |  |
| #176 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 7bbe08432d | 9af3544814 | eee0d0eeab | e6a012aa3d | tree(H) | docs | pass (5) | docs only |  |
| #177 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 7147d5d859 | 7bbe08432d | 1e08df793d | 97304011a8 | tree(H) | backend | pass (5) | local `build pgTest` H2 1014/0, pg 445/0 on the head tree (SCH-PW) |  |
| #178 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 0803decfe3 | 7147d5d859 | ba72883700 | 9fec762dc2 | tree(H) | docs | pass (5) | docs only |  |
| #179 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 451093a68f | 0803decfe3 | aa309bf744 | 152faa6c30 | tree(H) | docs | pass (5) | docs only |  |
| #180 | GOV-34 | 2026-12-10 (kietit2k6, squash) | 185c7a2a0e | 451093a68f | 738c8ebc79 | d3ca6b9368 | tree(H) | backend | pass (5) | local `build pgTest` H2 1025/0, pg 445/0 on the head tree (SCH-RND) |  |
| #181 | GOV-34 | 2026-12-10 (kietit2k6, squash) | f4ac02c080 | 185c7a2a0e | 998b56668f | bd91fe1689 | tree(H) | docs | pass (5) | docs only |  |
| #182 | GOV-34 | 2026-12-10 (kietit2k6, squash) | a951699ffa | f4ac02c080 | 4ad55d14c2 | 1a8ff2af8a | tree(H) | docs | pass (5) | docs only |  |
| #183 | GOV-34 | 2026-12-10 (kietit2k6, squash) | aacf7001af | a951699ffa | e14de1f3f2 | faa3ae8396 | tree(H) | docs, frontend | pass (5) | docs only (`Code/frontend/CLAUDE.md`) |  |
| #184 | GOV-34 | 2026-12-10 (kietit2k6, merge commit) | eefb3d7f84 | 150f934444 | 4b29464e1c | 205afdccae | tree(H) | .github, backend, docs, frontend | pass (5) | local `build pgTest` H2 1025/0, pg 445/0 + FE checks on H1 (REL-1.2.0) | title `Release/1.2.0`, empty body, no PW-INT Issue |
| #185 | GOV-34 | 2026-12-10 (kietit2k6, merge commit) | 93d47ef998 | aacf7001af | eefb3d7f84 | 205afdccae | tree(H) | .github, backend, frontend | pass (6) | same tree as #184 (205afdc) | no PW-INT Issue |
| #186 | GOV-34 | 2026-12-10 (kietit2k6, merge commit) | f02ca61dfd | 93d47ef998 | de164fa435 | bb00fa1d8e | tree(H) | docs | pass (5) | docs only |  |
| #187 | GOV-34 | 2026-12-11 (kietit2k6, merge commit) | f9d4ce5a3f | f02ca61dfd | d6d4b7bbb8 | c0e0a9659f | tree(H) | docs | pass (5) | docs only |  |
| #188 | GOV-34 | 2026-12-11 (kietit2k6, merge commit) | fbf5ab5b8c | f9d4ce5a3f | 8d2ef19860 | b815179e91 | tree(H) | frontend | pass (5) | FE format:check, lint, build on the head tree (FMT-01) |  |
| #189 | GOV-34 | 2026-12-11 (kietit2k6, merge commit) | ba63b53396 | fbf5ab5b8c | 912b77d8c3 | d399ffe4fa | tree(H) | docs | pass (5) | docs only |  |
| #190 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 6a2202f506 | ba63b53396 | 86f621cd96 | d284ee888f | tree(H) | docs | pass (5) | docs only | added 2026-12-11 after GOV-35 opened; no `WAIVE_PEER_REVIEW` |
| #191 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 8e67408217 | 6a2202f506 | 702849555b | 12dfc869ee | tree(H) | .github | pass (5) | `.github` only (new workflow); its first push run passed `build pgTest` (run 48741210151) | added 2026-12-11 after GOV-35 opened; no `WAIVE_PEER_REVIEW` |
| #192 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 65cc3b2bf1 | 8e67408217 | a066cc7a8c | 9dc7ef367b | tree(H) | docs | pass (5) | docs only | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #193 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 46ab1869cd | 65cc3b2bf1 | 21bf4d6ec2 | 2b5df7fdd1 | tree(H) | frontend | pass (5) | FE lint, build, check:theme 18/18, check:api-client 239/239 on the head tree (SCH-PW-UI) | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #194 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 52d42094f9 | 46ab1869cd | 4423ac7a32 | 134818833b | tree(H) | docs | pass (5) | docs only | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #195 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 4603116c52 | 52d42094f9 | 320da31932 | f84230c547 | tree(H) | docs | pass (5) | docs only (Quality re-run on 52d4209) | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #196 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 3285fa35d3 | 4603116c52 | 60ef701947 | 7b07b9db9d | tree(H) | .github | pass (5) | `.github` only (new job `npm-cache`); its first push run saved the npm cache (run 48765227977) | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #197 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | f2f0dd4f93 | 3285fa35d3 | 458e2a92d6 | 525c144b4c | tree(H) | docs | pass (5) | docs only; its `frontend` job restored the npm cache (CI-NPM, run 48765853835) | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #198 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 4956aec5b2 | f2f0dd4f93 | 7850144587 | 8888da8f8e | tree(H) | docs | pass (5) | docs only (AUDIT.md checklist 8) | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #199 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 868bffdb38 | 4956aec5b2 | e28ed4b862 | 4427ab4882 | tree(H) | backend, frontend, docs | pass (5) | CI test/pg/frontend on H (tree(H) == tree(S)); local `build pgTest` (H2 1025, pg 445) and FE checks on the same tree before commit (AUDIT.md AQ-01/04/05) | added 2026-12-11; no `WAIVE_PEER_REVIEW`; PR title left as the branch name |
| #200 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | bfb7e8a9c8 | 868bffdb38 | 3a1841ed77 | 936a8aeba6 | tree(H) | docs | pass (5) | docs only | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #202 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | b6f6e9d59b | bfb7e8a9c8 | 81e860b340 | a05c21ac47 | tree(H) | docs | pass (5) | docs only (AUDIT.md AN-01..AN-05) | added 2026-12-11; no `WAIVE_PEER_REVIEW`; merged before #201 |
| #201 | GOV-35 | 2026-12-11 (kietit2k6, merge commit) | 657f51b83c | b6f6e9d59b | 1744004f84 | 7bc9a803b9 | merge-tree(D, H) | backend | pass (5) | CI on H; S differs from H only in `docs/security/AUDIT.md` (from #202), `Code/` identical; local `build pgTest` on H's code before commit (H2 1027, pg 445) | added 2026-12-11; no `WAIVE_PEER_REVIEW` |
| #203 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | cd9b65a0e2 | 657f51b83c | 6981eab4d7 | 39e048f7a4 | tree(H) | docs | pass (5) | docs only | added 2026-12-12; no `WAIVE_PEER_REVIEW` |
| #204 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | 65e644b869 | cd9b65a0e2 | 3f089b84b5 | c5c9d179d3 | tree(H) | docs | pass (5) | docs only (AUDIT.md DEP-01, PM-01..PM-04) | added 2026-12-12; no `WAIVE_PEER_REVIEW` |
| #205 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | 609bb9b347 | 65e644b869 | 471dbcbc5b | 3e5b38e111 | merge-tree(D, H) | backend | pass (5) | CI on H; S differs from H only in AUDIT.md (#204); local `build pgTest` on H's code before commit (H2 1029, pg 445) | added 2026-12-12; no `WAIVE_PEER_REVIEW` |
| #206 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | 4818e3fc68 | 609bb9b347 | 3b9c5c29fc | 7046746cb5 | merge-tree(D, H) | frontend | pass (5) | CI on H; S differs from H only in files of #204/#205; FE checks on H before commit | added 2026-12-12; no `WAIVE_PEER_REVIEW` |
| #207 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | eeb79233c8 | 4818e3fc68 | 6f6f3ef373 | 6f857ee7ab | merge-tree(D, H) | .github | pass (5) | CI on H; S differs from H only in files of #204–#206; workflow runs only on push to `main` | added 2026-12-12; no `WAIVE_PEER_REVIEW` |
| #208 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | a4cd87f76a | eeb79233c8 | 2e40111481 | 4baf091af6 | tree(H) | docs | pass (5) | docs only | added 2026-12-12; no `WAIVE_PEER_REVIEW` |
| #210 | GOV-35 | 2026-12-12 (kietit2k6, merge commit) | c6e97ade35 | a4cd87f76a | 26a686400e | ef96e88e7a | tree(H) | frontend | pass (5) | FE lint, format:check, build, check:theme 18/18, check:api-client 239/239 on the head tree (UI-DB-POLISH) | added 2026-12-12; no `WAIVE_PEER_REVIEW` |

## Re-check script (read-only)

Run from the repo root. It fetches the PR heads (`refs/pull/<n>/head`) if they are missing, then prints one line per PR; every line must end with `diff-lines=0`.

```bash
for e in \
  43:fcf791954a27faef07d87237da109219d5ef04ae:94a4a063fecae1349dec6e05036b48b89a9946c1:anc \
  44:4b7e602cb5c451eb97dff96d616763f1d2ecf444:646a8e84c3bc87734c3700b4fb075ccaccf6754b:anc \
  45:56d4364c25e4950a3cd5646af5ca3e2db4e67112:424a27db45f7be0d9dd06e46a799ac16f9a416eb:anc \
  46:cdea36fe96f167a3a6ae610e7d148ee8c1cb29fd:d004266f37420baf4be16fc6168f91928f8ed70b:anc \
  47:f6f602d4a0ba0c7ebf69fcfd279f62f7fb84f181:2be2430b37386c7559f37bf57be1e941e7f453b6:anc \
  48:5d03acb7877b7c11729ce480a25d0fdce6b476f3:8e7db4b2f3a7861d9d6d63b75e236a4753c0e439:anc \
  49:0df1ec91f4074904997fd080574214ce707ca2b9:43f85004fea4bfdbfe36c5b251b043336a0058ed:anc \
  50:4b444920a0f3baac5ece876997a4f699aed82ba9:f40acbdc929fd89b103a86a27badea6641579dac:anc \
  51:1a91375e6de7e5390a92e60530bc1be1eb45267e:2887f7697b5291595d71771592033fea22deb82f:mt \
  67:dfd951fe90b9bb73c4639a40ec18c6f833b33678:c690ecad6dc7e8107457c031fe9f2a05135ab680:mt \
  68:ba40b6df1a75c0fd92752d407e840c41589bb1ba:d34407919323466f409d2d600113d9bed7030ffc:anc \
  69:fe15ab742d59ceca9eff6888acafb9c423c16d8c:91d3e57b55c8f7f8620c6bb0e5f9de71895d98e6:anc \
  70:64f44abcface64211f66b7a3ae813ef930efa710:930b5b29cf76f0d55e74a861a53a55bf12d2d1dc:anc \
  71:d9d23667c85b23757da1bc5ce9c273c86670a864:061ee333de1f43aa455b78c08f7ce4fe4e2a451b:anc \
  72:896e3474344eeda0180ab8853ea30d5db5db3fdf:53a0e3d7e1899289bb603f9666537902bc13d5d0:anc \
  73:ce36d260e73b2cd957ca884bf2db70a81dcf9843:3e996a09e848f9010637492d630913fe45755d30:anc \
  75:aa98eb94cb814191c31e98af5cd90cd6d0a6aaaa:d810a4ebdb9fea1946b1326643d3e65a1ca2d2d5:anc \
  91:96bc4c80c2fedee2f9e5e16029875dad08bed507:a46f56fb520e9d734e993c99befcaa64fb85658e:anc \
  93:38d1b23a85045c2b249ffc75cef94bfb8999108f:085f6bbfab25a1777d0e732afc53644ab99808a4:anc \
  94:8b3c097937dcd1657566019b6f73cff3f2b48c6b:a572d51f35462d9c12d798dc0aef2e67efc37c1c:mt \
  95:af2841b7af1c75f713280a8dbd9909f03c340e13:c3e675c056f79eb59812011cf4ba66d0749e1b5a:anc \
  97:a713e0d5d5351263656e9d1f585a6eb508894258:789e2e5d7def1dd960d484be9d2efb77ac7895ec:anc \
  98:60f12a02b13777a9425e161472e2fdf90040831b:a76a9ba0ee5736a4f522777abac7613c68c0aec6:mt \
  99:e75819455fae6600e7bc74557bae445e02989a70:7b7b9c0ca209b7fbafb4b338cec677dc3ac50ae0:mt \
  100:6d2d10a545e9731354bbc31259bc5ebefb62f798:4df8a535ffe7232a70268d6ec7b871f4a19b5f96:anc \
  133:0c00c4ddcf5bcc4abc35c6a46c735aad1e3a227e:14bf4028e58a140c3896a96e793da2c3e73ea465:anc \
  173:1b767b317fac33459a0355907f93d78be3d98678:6f73a6e14fb2c3407415941e63af1d2774de30ec:anc \
  174:4fc0cd74224e834af2e466507eb70d842c8da1eb:184a0673a2ade2fabb212f4934ab5cc0383a4a14:anc \
  175:9af354481422c2416a2d5082dadc3e3605d2779b:b3bb0ab06f16cdcbbccd2b53bc06c965c485f5d9:anc \
  176:7bbe08432d5b986cbb8e54ccf62e1c8c487a4629:eee0d0eeab66d556e9fb7dbbfded5a96476d7c3d:anc \
  177:7147d5d85969e36415928d7aa8c04aafcc182276:1e08df793d379f2bc53e7798589cacc7fed75cf2:anc \
  178:0803decfe3821eb863a9ede1750205c327df03cb:ba7288370078520f9b3f36c939c589496774f293:anc \
  179:451093a68f5cfe9f7532d425190409171992d07e:aa309bf7440532a2ead94f2fad527dac34da1a4b:anc \
  180:185c7a2a0e47d32c63641cbffb8af28c2df21ded:738c8ebc7960611a472881e1b4a9a7613e765a41:anc \
  181:f4ac02c080b7b9291f6b304c56a1cb05262a6fd4:998b56668f6f2362aa9b057a95df3448573fe3ba:anc \
  182:a951699ffaaecf253b66ccefc0db38bd64b63050:4ad55d14c27b9cf6e695d52c3d450a1d4576038b:anc \
  183:aacf7001af775d8234d5f83b1fcc7eda212fb44c:e14de1f3f26f7805d9664907381a91e16b52e7a4:anc \
  184:eefb3d7f84f4ee8053bb9815f8b10e7757be0401:4b29464e1c458ab750fd0ae0ec4e10c2ceddff4f:anc \
  185:93d47ef99846a5040e1f61633941abb9e9c63e94:eefb3d7f84f4ee8053bb9815f8b10e7757be0401:anc \
  186:f02ca61dfd29d9df74610d5efcf5f23b5578c733:de164fa435fa73fffa0e4dbcde5f30579463e58e:anc \
  187:f9d4ce5a3f66ab81966d8fb982c585ecad7f60a8:d6d4b7bbb83c0bfc29b8d61e0179f7126f9b9b0c:anc \
  188:fbf5ab5b8c5d52b8d52556405718b22e9f22a2c9:8d2ef1986017d17ea1949cdcee8d7e04511214cc:anc \
  189:ba63b53396c4d0d8e1bcfc2849c757d3193c8627:912b77d8c3bcf7941175297e47c9fb912e368fa0:anc \
  190:6a2202f506b94020e06bed3ce7f0b165a6e092b3:86f621cd9687438fd502a2a844cdadaa7ba6f727:anc \
  191:8e67408217c0c2d1b7e7af4ed981671ae28378ad:702849555be179af8423f01dbd7bb25d1128f970:anc \
  192:65cc3b2bf1811695740bc461bf889c14672aa5c8:a066cc7a8c5c345337441f03e7009c31f277fb38:anc \
  193:46ab1869cd616479b7d6d2c0ae9c10ad0e948561:21bf4d6ec290aa6fa38733e5bbfc4495e5b0952e:anc \
  194:52d42094f9037279cebdd0ad3cd50a2d3d99cd29:4423ac7a32d7568e90ce689d5c2b3f2d488a5653:anc \
  195:4603116c526705242b74e79e37b34c5d3605186c:320da3193216de264b6b1e7952997023a6b89240:anc \
  196:3285fa35d361f14ca035e08b6d7d2fff2a32b90a:60ef70194779194bf56bb2f2690d88674dde27f1:anc \
  197:f2f0dd4f9371cf4eef64b5fe740ba0f122582f2e:458e2a92d67441ae7c775bd5e3c2f3510ef9d24c:anc \
  198:4956aec5b21ff5263f3b86c71c26fae061e4f3ef:785014458776d6a7fa9c89ed23699df5dd0d2eab:anc \
  199:868bffdb38e4d50788d5de013ec59677a6f3d565:e28ed4b862d818cfe02966c1be0b6f8657789716:anc \
  200:bfb7e8a9c8f12fab636b04cc8ba4588213a325a3:3a1841ed77d16cbcbba70ae35d4bc4e001ca7336:anc \
  202:b6f6e9d59b8943c8f98788f51a2c83b25fcb3b11:81e860b340921c023202cfc1aedac3de4c2fc172:anc \
  201:657f51b83c177c7ef1c7047a6640616fc00c2bfa:1744004f84b72987c15aac164ac7c8c86084f662:mt \
  203:cd9b65a0e25c73d7a51b04f2fbb99c8558c022a8:6981eab4d787a62b043227c757eedc50a22c99e9:anc \
  204:65e644b8698d143e795a0cf9279b682a42e32d6b:3f089b84b5993c916827824550f73323156a1ce9:anc \
  205:609bb9b347a9143b5c7a5086e787daca15b63e2c:471dbcbc5b8b0baa7f966743741d028bd73923fe:mt \
  206:4818e3fc6814140d7d46e9499db1fff90a26c876:3b9c5c29fc389040c7ae254ef381ee4dbdb71853:mt \
  207:eeb79233c81fb53c28dc98fff02d2f8ec0eba3eb:6f6f3ef3730c751db88459cdafa3b4506bc3d93a:mt \
  208:a4cd87f76aa9d155945180b24a2fbf166f442bb6:2e401114816456ed6f40370abe851371e66f7b87:anc \
  210:c6e97ade350a13b8ade86112a639bdca9a6cf831:26a686400eed5e0825d4cd1ed83a2c1a053f3fde:anc
do
  IFS=: read -r n S H how <<<"$e"
  git cat-file -e "$H" 2>/dev/null || git fetch -q origin "pull/$n/head"
  D=$(git rev-parse "$S^1")
  if [ "$how" = anc ]; then M=$(git rev-parse "$H^{tree}"); else M=$(git merge-tree --write-tree "$D" "$H" | head -1); fi
  same=$([ "$(git rev-parse "$S^{tree}")" = "$M" ] && echo yes || echo NO)
  echo "#$n tree(S)==M:$same diff-lines=$(git diff "$M" "$S" | wc -l | tr -d ' ')"
done
```

## Codex review (TV1)

- Scope: this file and the output of the script above (`git diff M S` for each PR).
- Result: _pending_ (date, Codex run id or summary, findings).

When the result is recorded here, GOV-35 is DONE.
