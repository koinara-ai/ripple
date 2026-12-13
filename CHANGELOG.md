# Changelog

## [0.8.0](https://github.com/ivanzamarro/ripple/compare/v0.7.0...v0.8.0) (2026-12-13)


### ✨ Features

* **cli:** add ripple call, an agent-side command ([#500](https://github.com/ivanzamarro/ripple/issues/500)) ([ae61e07](https://github.com/ivanzamarro/ripple/commit/ae61e07c6d5d11b2e33b6dd666a305b1fe36d8af))
* **configuration:** declare command hooks in ripple.toml ([#491](https://github.com/ivanzamarro/ripple/issues/491)) ([573c442](https://github.com/ivanzamarro/ripple/commit/573c442e02b78dc6167ed7444089595f8c2f2870))
* **messaging:** run audit hooks after each commit ([#497](https://github.com/ivanzamarro/ripple/issues/497)) ([d83f659](https://github.com/ivanzamarro/ripple/commit/d83f6593e7d5e17c6e59d1ddf47af57a63874d35))


### 🐛 Bug fixes

* **daemon:** refuse RIPPLE_PORT=0 as a usage error ([#492](https://github.com/ivanzamarro/ripple/issues/492)) ([6bb6f66](https://github.com/ivanzamarro/ripple/commit/6bb6f66c12dd7ed709af2d2d922158840d433933))
* **wake:** drop an agent whose session is not found ([#493](https://github.com/ivanzamarro/ripple/issues/493)) ([dda962d](https://github.com/ivanzamarro/ripple/commit/dda962d433a034a3827c14c5604b9bab28942158))


### 📚 Documentation

* **hooks:** teach message hooks in skill and site ([#501](https://github.com/ivanzamarro/ripple/issues/501)) ([dba869e](https://github.com/ivanzamarro/ripple/commit/dba869e9e7fc0ba521695223bbe0a79133a5f877))

## [0.7.0](https://github.com/ivanzamarro/ripple/compare/v0.6.1...v0.7.0) (2026-12-13)


### ✨ Features

* **config:** agent and inspect read --config ([#470](https://github.com/ivanzamarro/ripple/issues/470)) ([cf03c04](https://github.com/ivanzamarro/ripple/commit/cf03c04862ddc8cdd804c9a56ad626bd2eee473b))
* **configuration:** declare a plugin agent in ripple.toml ([#459](https://github.com/ivanzamarro/ripple/issues/459)) ([e2ff893](https://github.com/ivanzamarro/ripple/commit/e2ff893695615d2299292d46d9209e8a03ea0aae))
* **configuration:** declare hooks in ripple.toml ([#479](https://github.com/ivanzamarro/ripple/issues/479)) ([340d237](https://github.com/ivanzamarro/ripple/commit/340d23750f58fbb6ade8a8093c77007f99aff0a0))
* **daemon:** log when it nears its fd limit ([#469](https://github.com/ivanzamarro/ripple/issues/469)) ([27037f1](https://github.com/ivanzamarro/ripple/commit/27037f175a235406411a393edfa1a2f0142e8a28))
* **messaging:** define hooks and store their outcomes ([#471](https://github.com/ivanzamarro/ripple/issues/471)) ([b4437a3](https://github.com/ivanzamarro/ripple/commit/b4437a37f3b7bdace626ceea16115e19af10cdb8))
* **messaging:** gate messages with built-in hooks ([#477](https://github.com/ivanzamarro/ripple/issues/477)) ([4a49b0b](https://github.com/ivanzamarro/ripple/commit/4a49b0bf6861885de5275964dddbe4caaaefbbf7))
* **messaging:** let a sender reply to its own message ([#446](https://github.com/ivanzamarro/ripple/issues/446)) ([6fddda9](https://github.com/ivanzamarro/ripple/commit/6fddda9a3be83e9eb1c115a7ef7dc40e18e4da05))
* **messaging:** run command hooks on messages ([#483](https://github.com/ivanzamarro/ripple/issues/483)) ([a696133](https://github.com/ivanzamarro/ripple/commit/a696133326e45843c33646d8751f403375d97884))
* **messaging:** scope agents to their contacts ([#467](https://github.com/ivanzamarro/ripple/issues/467)) ([a62ecfb](https://github.com/ivanzamarro/ripple/commit/a62ecfb7752b4c25951cd92c16b53910aeb6a0f0))
* **messaging:** wait acknowledges notes on request ([#444](https://github.com/ivanzamarro/ripple/issues/444)) ([b6af032](https://github.com/ivanzamarro/ripple/commit/b6af03223d710601df65bdcc76eedf4f20c90ec9))
* **plugin:** ship the Ripple plugin for Claude Code and OMP ([#445](https://github.com/ivanzamarro/ripple/issues/445)) ([de1a89c](https://github.com/ivanzamarro/ripple/commit/de1a89c119404f72aadb0be6132f85685f8e72d4))
* **wake:** a news request for in-session wake paths ([#476](https://github.com/ivanzamarro/ripple/issues/476)) ([2b5e12f](https://github.com/ivanzamarro/ripple/commit/2b5e12f8c340dd483b72617c75e3c9719f2251ad))
* **wake:** bind several wake paths at once ([#458](https://github.com/ivanzamarro/ripple/issues/458)) ([cdbaee9](https://github.com/ivanzamarro/ripple/commit/cdbaee93b05e41c70af79f10bdfdef543736b369))
* **wake:** log why the Herdr notifier typed nothing ([#460](https://github.com/ivanzamarro/ripple/issues/460)) ([f81e054](https://github.com/ivanzamarro/ripple/commit/f81e0548cee71bb920fbf2667c8247794f7a710f))
* **wake:** wake OMP agents through an extension ([#478](https://github.com/ivanzamarro/ripple/issues/478)) ([03246fe](https://github.com/ivanzamarro/ripple/commit/03246fe17b355307601df854e59c49b58aff7b5f))
* **wake:** wake OpenCode agents through their API ([#474](https://github.com/ivanzamarro/ripple/issues/474)) ([a04fd58](https://github.com/ivanzamarro/ripple/commit/a04fd580e2f615e640cd131bb1e248d4932d1934))


### 🐛 Bug fixes

* **cli:** help names presence in agent list ([#441](https://github.com/ivanzamarro/ripple/issues/441)) ([13fa072](https://github.com/ivanzamarro/ripple/commit/13fa072ee22b4396832cc62b6e7d8cc58a1980a3))
* **cli:** plain error lines, keep parseArgs reason ([#431](https://github.com/ivanzamarro/ripple/issues/431)) ([1e4a5c3](https://github.com/ivanzamarro/ripple/commit/1e4a5c3cdc19d3ea9b85d6c9e583ba01efe4963f))
* **cli:** time out an operator request ([#429](https://github.com/ivanzamarro/ripple/issues/429)) ([d5c1ca6](https://github.com/ivanzamarro/ripple/commit/d5c1ca6d35f2a66b793c0bab47acbdf289b4f826))
* **config:** check refuses a folder as mcp_config ([#436](https://github.com/ivanzamarro/ripple/issues/436)) ([b01292a](https://github.com/ivanzamarro/ripple/commit/b01292a3616529eeee8d53d7d7b5e48cf913a002))
* **config:** flush a file to disk before renaming it into place ([#381](https://github.com/ivanzamarro/ripple/issues/381)) ([b8cc4fb](https://github.com/ivanzamarro/ripple/commit/b8cc4fb5407f387e3938fc0dfe174887d086ddf4))
* **core:** say how to respond to a non-question ([#382](https://github.com/ivanzamarro/ripple/issues/382)) ([2ccad65](https://github.com/ivanzamarro/ripple/commit/2ccad65ce6a2cdf9dc7325948fcdacd39402b4e8))
* **daemon:** remove its token before it stops listening ([#449](https://github.com/ivanzamarro/ripple/issues/449)) ([e434a8d](https://github.com/ivanzamarro/ripple/commit/e434a8dbeec6ff5060b82ecd7fb39dceceddc4a6))
* **mcp:** advertise text limits in UTF-16 units ([#437](https://github.com/ivanzamarro/ripple/issues/437)) ([a8a35f1](https://github.com/ivanzamarro/ripple/commit/a8a35f1b0b9558c7bbc0bcccd93ad81d96ac7466))
* **messaging:** count the text limits in UTF-16 code units ([#443](https://github.com/ivanzamarro/ripple/issues/443)) ([#468](https://github.com/ivanzamarro/ripple/issues/468)) ([9b476fb](https://github.com/ivanzamarro/ripple/commit/9b476fb990717a3fb3352da55a838f83ba4aaff2))
* **messaging:** end waits a turn apart on a stop ([#432](https://github.com/ivanzamarro/ripple/issues/432)) ([5fa95af](https://github.com/ivanzamarro/ripple/commit/5fa95af1f2a8d3dcc46fdebc1f123bf302d6c02f))
* **skill:** reach named agents, follow only pointer tags ([#442](https://github.com/ivanzamarro/ripple/issues/442)) ([568e5a0](https://github.com/ivanzamarro/ripple/commit/568e5a0026f96fc65941feb1e93bc3918c4c58cb))
* **store:** let one of two racing daemons win ([#434](https://github.com/ivanzamarro/ripple/issues/434)) ([ea93994](https://github.com/ivanzamarro/ripple/commit/ea93994f5ce59987fc092bad822dfb503f045fd2))
* wake an agent for an abandoned question ([#368](https://github.com/ivanzamarro/ripple/issues/368)) ([165cd5b](https://github.com/ivanzamarro/ripple/commit/165cd5b70d1883f24bcc02d575a255af1426afba))
* **wake:** close Claude Code waking on a stop ([#386](https://github.com/ivanzamarro/ripple/issues/386)) ([b3e31bd](https://github.com/ivanzamarro/ripple/commit/b3e31bdb4714f91abafc383ee14436347044ca34))
* **wake:** harden the Herdr adapter edges ([#464](https://github.com/ivanzamarro/ripple/issues/464)) ([78ea63e](https://github.com/ivanzamarro/ripple/commit/78ea63ec7891e2dfd98c19f8766daef10fdac883))


### ⚡ Performance

* **messaging:** list conversations without the whole history ([#395](https://github.com/ivanzamarro/ripple/issues/395)) ([b116d2a](https://github.com/ivanzamarro/ripple/commit/b116d2a76b6bb6f2f412fedf2430c369641db9c7))


### 📚 Documentation

* **changelog:** point commit links at rewritten commits ([#420](https://github.com/ivanzamarro/ripple/issues/420)) ([38ccdb0](https://github.com/ivanzamarro/ripple/commit/38ccdb05d62b26bf72b949915f04f634c8185e22))
* headline on phones; drop status and alternatives ([#490](https://github.com/ivanzamarro/ripple/issues/490)) ([86775ab](https://github.com/ivanzamarro/ripple/commit/86775ab7f9da6b40efeda5f4e213bdfeca35b0ca))
* **site:** give Claude Code a token helper ([#452](https://github.com/ivanzamarro/ripple/issues/452)) ([742288a](https://github.com/ivanzamarro/ripple/commit/742288a84778fedcc938b8e829fb3988a86fb26f))
* **skill:** name each tool's arguments ([#439](https://github.com/ivanzamarro/ripple/issues/439)) ([16b299a](https://github.com/ivanzamarro/ripple/commit/16b299a77dd9a85a5d7ba5ae54b74626c814ffdf))

## [0.6.1](https://github.com/ivanzamarro/ripple/compare/v0.6.0...v0.6.1) (2026-12-12)


### 🐛 Bug fixes

* **cli:** send the operator token only to its daemon ([#367](https://github.com/ivanzamarro/ripple/issues/367)) ([7c461ef](https://github.com/ivanzamarro/ripple/commit/7c461ef5e20ac21cb22c01e9d472a168bfb89c42))
* write the skill one safe way in install and apply ([#359](https://github.com/ivanzamarro/ripple/issues/359)) ([34aab80](https://github.com/ivanzamarro/ripple/commit/34aab80d010a80818d68c5784ad4d9175032dd6e))

## [0.6.0](https://github.com/ivanzamarro/ripple/compare/v0.5.0...v0.6.0) (2026-12-12)


### ✨ Features

* watch the conversations between agents ([#311](https://github.com/ivanzamarro/ripple/issues/311)) ([d3a4d59](https://github.com/ivanzamarro/ripple/commit/d3a4d592bf338abbd3fd958cfff3e890939b56ab))


### 🐛 Bug fixes

* **config:** keep a rotated token on a lost answer or signal ([#322](https://github.com/ivanzamarro/ripple/issues/322)) ([d6576c5](https://github.com/ivanzamarro/ripple/commit/d6576c562fbc3e36e7283c0dee4c35f9e8fe1732))
* refuse a write whose token went stale ([#328](https://github.com/ivanzamarro/ripple/issues/328)) ([073a153](https://github.com/ivanzamarro/ripple/commit/073a1532a30b46716d12be7cf5ebda4d57d1a557))
* settle every Herdr call and close them on a stop ([#339](https://github.com/ivanzamarro/ripple/issues/339)) ([03f0a99](https://github.com/ivanzamarro/ripple/commit/03f0a99adf20d7ad1c966cfaa944039dcff4e150))


### 📚 Documentation

* call the tools from your own code ([#338](https://github.com/ivanzamarro/ripple/issues/338)) ([c970689](https://github.com/ivanzamarro/ripple/commit/c9706891815cce4269e46e5efd4580ae4fd8e0dc))
* correct wake logging and Windows install ([#342](https://github.com/ivanzamarro/ripple/issues/342)) ([9606c87](https://github.com/ivanzamarro/ripple/commit/9606c87ab049aa795c7d677585eb2e2819ab8b38))
* record the 0.5.0 release on the site ([#318](https://github.com/ivanzamarro/ripple/issues/318)) ([a53ea09](https://github.com/ivanzamarro/ripple/commit/a53ea09b6e1e05d42b00ffaa84f5f026af910c30))

## [0.5.0](https://github.com/ivanzamarro/ripple/compare/v0.4.0...v0.5.0) (2026-12-12)


### ✨ Features

* wake Claude Code through its inbox socket ([#310](https://github.com/ivanzamarro/ripple/issues/310)) ([f13f061](https://github.com/ivanzamarro/ripple/commit/f13f061a842231547dd941dd1da631a2447d6539))


### 🐛 Bug fixes

* set the /mcp idle timeout after authentication ([#299](https://github.com/ivanzamarro/ripple/issues/299)) ([a818741](https://github.com/ivanzamarro/ripple/commit/a8187415ceec35ed0d1e0fff37af557572886699))


### 📚 Documentation

* record the whole-codebase audit of 2026-12-11 ([#290](https://github.com/ivanzamarro/ripple/issues/290)) ([60592ac](https://github.com/ivanzamarro/ripple/commit/60592aca0f893d5c546cd3b622e40b3b0731930c))
* research how each harness can be woken ([#293](https://github.com/ivanzamarro/ripple/issues/293)) ([e98d40b](https://github.com/ivanzamarro/ripple/commit/e98d40b4e5e825636ca91a58d2718bf6b532ae99))

## [0.4.0](https://github.com/ivanzamarro/ripple/compare/v0.3.0...v0.4.0) (2026-12-11)


### ✨ Features

* **config:** add omp; set up real runs with apply ([#212](https://github.com/ivanzamarro/ripple/issues/212)) ([05f37b3](https://github.com/ivanzamarro/ripple/commit/05f37b37d8b07564bdfb05bd1e7470b625322b00))
* **skill:** search messages by text, sender and kind ([#146](https://github.com/ivanzamarro/ripple/issues/146)) ([73a53e6](https://github.com/ivanzamarro/ripple/commit/73a53e699af831d1bb8921e2dac91a3b4085b040))

## [0.3.0](https://github.com/ivanzamarro/ripple/compare/v0.2.0...v0.3.0) (2026-12-11)


### ✨ Features

* **config:** ripple.toml, config check and apply ([#136](https://github.com/ivanzamarro/ripple/issues/136)) ([4240d86](https://github.com/ivanzamarro/ripple/commit/4240d86b5b86f3be904f99da35e9995bc55180c9))
* send one message to several agents ([#154](https://github.com/ivanzamarro/ripple/issues/154)) ([323bc04](https://github.com/ivanzamarro/ripple/commit/323bc04fcdaee3296fae3a6c38a0a03967a2c4d5))
* show whether an agent is there ([#131](https://github.com/ivanzamarro/ripple/issues/131)) ([9b435bc](https://github.com/ivanzamarro/ripple/commit/9b435bc91babb667b63c0369956f8b17ebc6422d))


### 🐛 Bug fixes

* index each agent's news and measure the load ([#204](https://github.com/ivanzamarro/ripple/issues/204)) ([655c38f](https://github.com/ivanzamarro/ripple/commit/655c38f6373d179069dda6e550642da4ae4dafbb))
* **skill:** follow only the pointer, reach the agent meant ([#181](https://github.com/ivanzamarro/ripple/issues/181)) ([400ae1e](https://github.com/ivanzamarro/ripple/commit/400ae1e21adfdace0fe34f893c57642bdd8a0c00))


### 📚 Documentation

* decide how Ripple ships as a harness plugin ([#143](https://github.com/ivanzamarro/ripple/issues/143)) ([369d68d](https://github.com/ivanzamarro/ripple/commit/369d68d1511deaeb7eb1e0dc716f53502c21e330))
* design message hooks in ADR 0025 ([#161](https://github.com/ivanzamarro/ripple/issues/161)) ([7a921b3](https://github.com/ivanzamarro/ripple/commit/7a921b33f6e2bc99bb443b6cbbb1422a9b6e0f68))
* keep the site's release and verified claims true ([#199](https://github.com/ivanzamarro/ripple/issues/199)) ([611dc3b](https://github.com/ivanzamarro/ripple/commit/611dc3b5df1820b1a91f2fe77be74ab9005ad3bd))

## [0.2.0](https://github.com/ivanzamarro/ripple/compare/v0.1.0...v0.2.0) (2026-12-11)


### ✨ Features

* **daemon:** wake idle agents through Herdr. `ripple serve --wake herdr` types a pointer into an idle agent's Herdr pane when news arrives, and waits for a working agent's turn to end. Verified in a real run with an OMP coordinator and an OpenCode builder ([#112](https://github.com/ivanzamarro/ripple/pull/112), [#124](https://github.com/ivanzamarro/ripple/pull/124))
* **skill:** treat a Herdr pointer as a call to `wait`. Run `ripple skill install` again after upgrading ([#119](https://github.com/ivanzamarro/ripple/pull/119))


### 📚 Documentation

* OMP is verified with a real run, beside Claude Code and OpenCode ([#98](https://github.com/ivanzamarro/ripple/pull/98))
* new guides: Wake agents in Herdr, and Orchestration patterns for AI coding agents ([#112](https://github.com/ivanzamarro/ripple/pull/112), [#122](https://github.com/ivanzamarro/ripple/pull/122))
* Ripple and the alternatives, from primary sources ([#107](https://github.com/ivanzamarro/ripple/pull/107))

## 0.1.0 (2026-12-11)


### Features

* add a clock port and the system clock ([c310d16](https://github.com/ivanzamarro/ripple/commit/c310d16fdd0e874c5ccfb57117ed8770e1d6d8f6))
* **cli:** add ripple inspect message ([c2ff749](https://github.com/ivanzamarro/ripple/commit/c2ff749db335acde4d9f7e0e305914273ad3ff59))
* **cli:** follow next_cursor when inspecting an inbox ([e57bc98](https://github.com/ivanzamarro/ripple/commit/e57bc98e0402a7e214cb7a2f0cd139ae2deb3a96))
* **cli:** format listings as aligned columns ([e8c67d5](https://github.com/ivanzamarro/ripple/commit/e8c67d5fab67ad29279bfe110ff15461b6e41b99))
* **cli:** inspect an agent's inbox ([b703dba](https://github.com/ivanzamarro/ripple/commit/b703dbacf0d6683bcc4c279a62c337b42add3c20))
* **cli:** list agents with their status ([19aea29](https://github.com/ivanzamarro/ripple/commit/19aea2914663d17af410e8af445316814063c27b))
* **cli:** print version with --version ([a5e0d47](https://github.com/ivanzamarro/ripple/commit/a5e0d47ffa0d3486d19528007ee58c671e1aa283))
* **cli:** read counts, flags and lists from answers ([b1cf366](https://github.com/ivanzamarro/ripple/commit/b1cf366625c0f13920d1711abd28fd0853b7285e))
* **cli:** read optional fields from answers ([dbe7c88](https://github.com/ivanzamarro/ripple/commit/dbe7c88b4c3d2f356ced2869f613c73e600054e3))
* **cli:** remove an agent ([cb29167](https://github.com/ivanzamarro/ripple/commit/cb29167db321598c14c1108fd5955d6d40f048d0))
* **cli:** rotate an agent token ([1e25d9f](https://github.com/ivanzamarro/ripple/commit/1e25d9f9d0f9661414170c8a8cb2e70762233249))
* **daemon:** end every wait with no news on stop ([f3a6aa5](https://github.com/ivanzamarro/ripple/commit/f3a6aa576000279fc403c00acae7c8b65df25fb1))
* manage agents, send messages and list inboxes ([b6cd26b](https://github.com/ivanzamarro/ripple/commit/b6cd26b9cec87ddf71b829ed00b4db5d2082801a))
* **mcp:** add the acknowledge tool ([ae6802a](https://github.com/ivanzamarro/ripple/commit/ae6802a4cb722ae6ceee3b8c94dcc3ec92d732f4))
* **mcp:** add the conversations tool ([f075362](https://github.com/ivanzamarro/ripple/commit/f075362fdaa689c759c5331c1447588ad7abe073))
* **mcp:** add the questions tool ([039b0aa](https://github.com/ivanzamarro/ripple/commit/039b0aac7eeba6c6d5a36f9e6d05daa814db2913))
* **mcp:** add the read tool ([68d4c3a](https://github.com/ivanzamarro/ripple/commit/68d4c3a5878eccf1cf9606dd002a67e60410d413))
* **mcp:** add the reply tool ([3433daa](https://github.com/ivanzamarro/ripple/commit/3433daabfb6eeea1e0bdcc60907f8491219d9202))
* **mcp:** add the send and inbox tools ([61e6f1b](https://github.com/ivanzamarro/ripple/commit/61e6f1b6f1664bd021be96049754913866ad864d))
* **mcp:** add the wait tool ([8f2b36f](https://github.com/ivanzamarro/ripple/commit/8f2b36fd342935201647edcd249054d17131dcbc))
* **mcp:** add the withdraw tool ([b6c295c](https://github.com/ivanzamarro/ripple/commit/b6c295c0c5e5a610e77e167dc322aee6276165d3))
* **mcp:** read a list of text arguments ([5d50beb](https://github.com/ivanzamarro/ripple/commit/5d50bebc7cfd49c133e1e1c32c300c11c4ff466e))
* **mcp:** read an optional number argument ([7bea844](https://github.com/ivanzamarro/ripple/commit/7bea8444b0605da055c07fc5cfd7b309e05bdfdf))
* **mcp:** read text arguments by name ([3ddc011](https://github.com/ivanzamarro/ripple/commit/3ddc011be11146631cee2c145e7458717d5d729c))
* **mcp:** take an idempotency key on reply ([5ecaa1e](https://github.com/ivanzamarro/ripple/commit/5ecaa1e9227f648d848c8ba4c2b1ff4e2b84308e))
* **messaging:** abandon a question on an agent removal ([f894e8c](https://github.com/ivanzamarro/ripple/commit/f894e8c007b1d2fe37fffcb15d11a85f9c7d4219))
* **messaging:** abandon only a pending question ([aa0605d](https://github.com/ivanzamarro/ripple/commit/aa0605d7240460fba39c70a5cb22e168288c0de5))
* **messaging:** abandon pending questions on removal ([cf22d1d](https://github.com/ivanzamarro/ripple/commit/cf22d1dc4141e9d6ac9e6518a34d6df113d3d5bf))
* **messaging:** acknowledge all named messages or none ([88fbd1a](https://github.com/ivanzamarro/ripple/commit/88fbd1aaa28ff331623a56e336193b9873ec322b))
* **messaging:** acknowledge message by its recipient ([e3e6820](https://github.com/ivanzamarro/ripple/commit/e3e682086b5f508c6c476f5d9c8b0e0432809f80))
* **messaging:** acknowledge the message replied to ([9b8a21e](https://github.com/ivanzamarro/ripple/commit/9b8a21e4b03ca07862bf7c3f74c10e445e213299))
* **messaging:** acknowledge the messages named ([385a629](https://github.com/ivanzamarro/ripple/commit/385a629e7b9fde7e4f055c31f8662908bebb686c))
* **messaging:** add conversation entity ([e77c07e](https://github.com/ivanzamarro/ripple/commit/e77c07e5590265dd67e46b7e5ffe5d6ab5d7163d))
* **messaging:** add idempotency keys ([e1ebb4c](https://github.com/ivanzamarro/ripple/commit/e1ebb4cb3e494f7f4b44e2a00b26eb8804157e2f))
* **messaging:** add message ids value object ([810bab4](https://github.com/ivanzamarro/ripple/commit/810bab4eab05fa6cec15b1d4c1ed9ce87dfe399e))
* **messaging:** add message kinds ([ef46c84](https://github.com/ivanzamarro/ripple/commit/ef46c84966aff3b5bfa7d956582642f62ebf875e))
* **messaging:** add plain-text message bodies ([ef05fee](https://github.com/ivanzamarro/ripple/commit/ef05fee96c220382376175cec61ac8384e32d822))
* **messaging:** add random message ids ([c6cb813](https://github.com/ivanzamarro/ripple/commit/c6cb813acd4f529086da73e89b4554466806b554))
* **messaging:** add the silent notifier ([bd57705](https://github.com/ivanzamarro/ripple/commit/bd57705b4f631a0e2224d3104ff0c86acbd591e5))
* **messaging:** add the withdraw question use case ([b7f0a72](https://github.com/ivanzamarro/ripple/commit/b7f0a724484a40ea4b229a31d4d53bda58d2dceb))
* **messaging:** add unread batch domain service ([5080364](https://github.com/ivanzamarro/ripple/commit/508036405960df8cbc11234af69a6b3456febd4a))
* **messaging:** announce a removal's abandonments ([aeebb15](https://github.com/ivanzamarro/ripple/commit/aeebb151a3e0559c24fd48c1589bbe71ff40fd16))
* **messaging:** announce a reply to its recipient ([c101464](https://github.com/ivanzamarro/ripple/commit/c10146489bc5afc70257c7da9dc8c1ff498bfe51))
* **messaging:** announce a send to its recipient ([6f74181](https://github.com/ivanzamarro/ripple/commit/6f741810aa781fd0b6c8f167b78f94e936abc7bd))
* **messaging:** announce a withdrawal to the asked agent ([7ea690a](https://github.com/ivanzamarro/ripple/commit/7ea690a76d43c538f787516df54c00c0862a389c))
* **messaging:** announce news to agents after commit ([c0a4e93](https://github.com/ivanzamarro/ripple/commit/c0a4e934fc29f039bf2d3a2bd0fdb591db92541f))
* **messaging:** authenticate agents by token ([f98f073](https://github.com/ivanzamarro/ripple/commit/f98f07361b7e1c3b06712cbe740d831d93a33a5a))
* **messaging:** carry stable refusal codes ([aa801cb](https://github.com/ivanzamarro/ripple/commit/aa801cb1c5fe861c367e5f57659962d5d3f261cd))
* **messaging:** change nothing for a client that left ([21e3445](https://github.com/ivanzamarro/ripple/commit/21e3445b1a9950080e10f1255d30397bc8d17af3))
* **messaging:** check that an agent holds a token ([29f2d2f](https://github.com/ivanzamarro/ripple/commit/29f2d2fb085e53cb41e4a8dc232144d9c379d5e4))
* **messaging:** count a conversation's open messages ([8d7ed8f](https://github.com/ivanzamarro/ripple/commit/8d7ed8f93ee4cd73bfed4d02b9501cfb855ebd99))
* **messaging:** count a recipient's open messages ([9b83862](https://github.com/ivanzamarro/ripple/commit/9b83862f42031ae8085bed900ef3a13e9b060264))
* **messaging:** count a recipient's unread messages ([4a309a9](https://github.com/ivanzamarro/ripple/commit/4a309a980353ca8de02c10f52780a592e78d1f95))
* **messaging:** count told abandonments in the budget ([4b92463](https://github.com/ivanzamarro/ripple/commit/4b92463936acdeac9ebdd2ffdb15ab2290636197))
* **messaging:** create a kind for a reply ([482e983](https://github.com/ivanzamarro/ripple/commit/482e9833ef40d222b01ebe04b89cdcf5244f168b))
* **messaging:** end a subscription at its deadline ([b7844f3](https://github.com/ivanzamarro/ripple/commit/b7844f3ad35ae9ec783df74a56d4cc8337a92ebd))
* **messaging:** end a subscription when its client aborts ([05c55d7](https://github.com/ivanzamarro/ripple/commit/05c55d7acf8ff0f36244263815ad7c09ebb1d291))
* **messaging:** end a wait whose token was rotated ([dd2f429](https://github.com/ivanzamarro/ripple/commit/dd2f429196a6a935941c37b4f8737e55136f26d5))
* **messaging:** end a wait's subscription when it returns ([22849b2](https://github.com/ivanzamarro/ripple/commit/22849b2cef378477648cd76d1e944720124d871a))
* **messaging:** end every wait when the daemon stops ([bdae7c4](https://github.com/ivanzamarro/ripple/commit/bdae7c4b10678f7e42d0efaa01f07d8945657816))
* **messaging:** find a message by sender and key ([de1739f](https://github.com/ivanzamarro/ripple/commit/de1739f2d1835588145bba096d672b306ecffab0))
* **messaging:** find a recipient's unread messages ([bb9a25c](https://github.com/ivanzamarro/ripple/commit/bb9a25c613f4ed22744979912288ce4feb0a54ee))
* **messaging:** find an agent's conversations ([d9448af](https://github.com/ivanzamarro/ripple/commit/d9448af275242b413086dbc3e4a2df8feb0e60b2))
* **messaging:** find an agent's conversations in SQLite ([002f31f](https://github.com/ivanzamarro/ripple/commit/002f31fa2fe329065a51eb64c887b92e831a9a9a))
* **messaging:** find an agent's pending questions ([8ef0100](https://github.com/ivanzamarro/ripple/commit/8ef01007ee988d0aa35ee8d02db815e0e5e1c409))
* **messaging:** find an agent's untold abandonments ([504ce05](https://github.com/ivanzamarro/ripple/commit/504ce05af21ebb8e7550918cf0fdd0edbe2e3d11))
* **messaging:** find conversation messages in SQLite ([59ff8f7](https://github.com/ivanzamarro/ripple/commit/59ff8f70d0de60b4d0d79a3c266a3a9c801e562e))
* **messaging:** find the messages of a conversation ([8589cf2](https://github.com/ivanzamarro/ripple/commit/8589cf2dcf387179b746aa989062e3d0517249c4))
* **messaging:** find unread messages in SQLite ([b285572](https://github.com/ivanzamarro/ripple/commit/b285572a5a387556e9829ceb78905fc988d71342))
* **messaging:** give a wait a deadline ([128e1b8](https://github.com/ivanzamarro/ripple/commit/128e1b84be19e298beb61ea09d76cbe1492d7d72))
* **messaging:** hold a wait until news arrives ([5630d28](https://github.com/ivanzamarro/ripple/commit/5630d2826d3f77422eb0a977153c47731c362f1f))
* **messaging:** issue and hash agent tokens ([97c2006](https://github.com/ivanzamarro/ripple/commit/97c2006b486bf7ae2c60c9cdcc29f01439fc3c31))
* **messaging:** judge a reply repeated by its content ([cde2a92](https://github.com/ivanzamarro/ripple/commit/cde2a92013c55610c6eb381ea8d76444fd4b66e2))
* **messaging:** keep a message's idempotency key ([04eb94c](https://github.com/ivanzamarro/ripple/commit/04eb94c7f94dfa9c828858aa4b2d3e0996b4fc56))
* **messaging:** keep a read within its budget ([dfa19d9](https://github.com/ivanzamarro/ripple/commit/dfa19d9079f5e2f37d3f387316eaeed0f49607e1))
* **messaging:** keep an abandoned question on withdraw ([84a4912](https://github.com/ivanzamarro/ripple/commit/84a4912b370245fc53bc6193d37ba139e6ef16bd))
* **messaging:** keep the idempotency key of a reply ([7ff924f](https://github.com/ivanzamarro/ripple/commit/7ff924f5dd0c9551a0a42e26720aabb3115e6531))
* **messaging:** let a failed notification change nothing ([62eb7ff](https://github.com/ivanzamarro/ripple/commit/62eb7ff3002e9e30feb61d7292a02abdab881dc7))
* **messaging:** list 50 questions of each, counting more ([8dbccb0](https://github.com/ivanzamarro/ripple/commit/8dbccb02c9f8547fcb2e36d3f0cc9942175dbe43))
* **messaging:** list a recipient's open messages ([1b2eae3](https://github.com/ivanzamarro/ripple/commit/1b2eae3614891cba0c97f4db057d92f651659878))
* **messaging:** list agents with their status ([98a1f74](https://github.com/ivanzamarro/ripple/commit/98a1f74c67034f34ba76ed7ae1aaab633ae4a8cb))
* **messaging:** list an agent's conversations ([8f83c09](https://github.com/ivanzamarro/ripple/commit/8f83c09ac27f2f86088f76159eb925d49c13b24f))
* **messaging:** list an agent's open messages ([f83d74c](https://github.com/ivanzamarro/ripple/commit/f83d74c8452f32a70f19980db8f938b772d35e2e))
* **messaging:** list named messages not returned ([74b5b6a](https://github.com/ivanzamarro/ripple/commit/74b5b6afffe7b595118510af682fb55278128229))
* **messaging:** list the messages of a conversation ([06d8686](https://github.com/ivanzamarro/ripple/commit/06d8686d3790182fc90514d620e22c919910f3ce))
* **messaging:** list the pending questions of an agent ([a84f305](https://github.com/ivanzamarro/ripple/commit/a84f305d74fd29e1fa4ae2c3aa773864555b41b0))
* **messaging:** map a message with its body ([ca88c5b](https://github.com/ivanzamarro/ripple/commit/ca88c5b288c0d025a63e80cc9b7333bab1a62b1a))
* **messaging:** mark message read by its recipient ([3e87789](https://github.com/ivanzamarro/ripple/commit/3e877893f6ecea6c080288add79bbd840e77dd47))
* **messaging:** name the other agent of a conversation ([6610a08](https://github.com/ivanzamarro/ripple/commit/6610a08002069d76c3b3d0aebdba5d56d06579f9))
* **messaging:** page an inbox 100 messages at a time ([b80d90f](https://github.com/ivanzamarro/ripple/commit/b80d90f35da51a5e108fb43be3b1434100dd5178))
* **messaging:** page conversation messages by 100 ([28c3b5e](https://github.com/ivanzamarro/ripple/commit/28c3b5ed35074abea92e19d5c2b9586b09b82b06))
* **messaging:** page conversations 50 at a time ([c494a40](https://github.com/ivanzamarro/ripple/commit/c494a40b7ef9d0c55de83d111d0035aea46d5d67))
* **messaging:** page open messages after a message ([c0f9c48](https://github.com/ivanzamarro/ripple/commit/c0f9c48452bbe834d3b0d6677b4b2991ef6ecee2))
* **messaging:** persist agents in sqlite ([4d5a04a](https://github.com/ivanzamarro/ripple/commit/4d5a04ab9243f5e8d634d0c166ab026f6df315c0))
* **messaging:** questions, withdraw and reply retries ([9b4ea9f](https://github.com/ivanzamarro/ripple/commit/9b4ea9f5231d4649571fd1d5e4ace97ac437b0ce))
* **messaging:** raise an agent's signal on rotation ([a5d469a](https://github.com/ivanzamarro/ripple/commit/a5d469a3d68c6b12bb65290959bb85e652c0b682))
* **messaging:** read a text as a possible agent name ([2677218](https://github.com/ivanzamarro/ripple/commit/2677218e460f4f7c5f335acba7b25d1a5c6bc8c9))
* **messaging:** read the messages named by id ([63fbf68](https://github.com/ivanzamarro/ripple/commit/63fbf686db2764462076336d02fc18089a23fda3))
* **messaging:** read the oldest unread messages ([4761042](https://github.com/ivanzamarro/ripple/commit/47610425576096fac45ed47977ab25d0b6ae8ab3))
* **messaging:** rebuild a message with every state ([f5b61da](https://github.com/ivanzamarro/ripple/commit/f5b61da2b8058fa9fe002e7778ef481c6de1a980))
* **messaging:** record when an abandonment is told ([092b627](https://github.com/ivanzamarro/ripple/commit/092b627516078841ece960b7bd80b5b477cc33e3))
* **messaging:** refuse a cursor from another inbox ([dd8209e](https://github.com/ivanzamarro/ripple/commit/dd8209ed7fac696969a1e54fb5c588dfb94a67dc))
* **messaging:** refuse a foreign conversation cursor ([222f9dd](https://github.com/ivanzamarro/ripple/commit/222f9dd957962228f5e2b68cb7156256bb7bf655))
* **messaging:** refuse a foreign conversations cursor ([59578f9](https://github.com/ivanzamarro/ripple/commit/59578f941781f72364af9b8eb5408ea4f8f7e3f5))
* **messaging:** refuse a key reused for other content ([4d262b8](https://github.com/ivanzamarro/ripple/commit/4d262b8d58c0778505f6bcf71795e3289f7f6dc3))
* **messaging:** refuse a message to its own sender ([9b3ecbb](https://github.com/ivanzamarro/ripple/commit/9b3ecbbee560b840574f11fbd61b19b222483754))
* **messaging:** refuse a reply by the sender ([94083be](https://github.com/ivanzamarro/ripple/commit/94083be0cfcf11d44b53f2d6eecd4e1869ce9dfe))
* **messaging:** refuse a reply to a removed agent ([d55d690](https://github.com/ivanzamarro/ripple/commit/d55d6900654d8e575173a663304a100b9630ff7b))
* **messaging:** refuse a second answer to a question ([7c6cf75](https://github.com/ivanzamarro/ripple/commit/7c6cf7507c54e4dab54ab62b49865c9f3bcd1081))
* **messaging:** refuse a timeout outside 0 to 600 ([989d7fe](https://github.com/ivanzamarro/ripple/commit/989d7fea9606f3dc73ed1f0441ee9c10fee14ae9))
* **messaging:** refuse a withdraw by the asked agent ([82ef56e](https://github.com/ivanzamarro/ripple/commit/82ef56e1239d860520f19f2b94a3a75861b7a885))
* **messaging:** refuse acknowledgement by the sender ([b999153](https://github.com/ivanzamarro/ripple/commit/b9991531d5ddd6adef066d21d1bad8b02ff9f848))
* **messaging:** refuse addresses with @ ([544e3bd](https://github.com/ivanzamarro/ripple/commit/544e3bd1708eb3154323a3043da04c276692e63e))
* **messaging:** refuse an answer after a removal ([fbfab2a](https://github.com/ivanzamarro/ripple/commit/fbfab2a40da21dd92f4e20f71622e1848870e8ff))
* **messaging:** refuse an answer to a non-question ([ca17fa3](https://github.com/ivanzamarro/ripple/commit/ca17fa3a21f33bb3871f50232b8243eeb819ddd7))
* **messaging:** refuse an answer to a withdrawn question ([19255c8](https://github.com/ivanzamarro/ripple/commit/19255c85bc41530845afbe32ee0ccfa966584fa9))
* **messaging:** refuse to read an unknown message ([8057ab9](https://github.com/ivanzamarro/ripple/commit/8057ab9772cf862da5bb3a39ae8cecc075ebab7b))
* **messaging:** refuse to remove an unknown agent ([ad30884](https://github.com/ivanzamarro/ripple/commit/ad30884e902b943e02745334637324391774446a))
* **messaging:** refuse to rotate a removed agent ([3c11dac](https://github.com/ivanzamarro/ripple/commit/3c11dacd12d6d58545adde44d6823f45d70a8e1a))
* **messaging:** refuse to rotate an unknown agent ([8731b3f](https://github.com/ivanzamarro/ripple/commit/8731b3fcbbe317d1b07880fc9727cbfe655c4203))
* **messaging:** refuse to send to a removed agent ([f837609](https://github.com/ivanzamarro/ripple/commit/f8376090757e9e4f2f79a89d452d18a2f91fbc49))
* **messaging:** refuse to show an unknown message ([f6b2238](https://github.com/ivanzamarro/ripple/commit/f6b2238fc744c5fe5ce2161ef7c0878084acd52f))
* **messaging:** refuse to withdraw an answered question ([a6f5456](https://github.com/ivanzamarro/ripple/commit/a6f5456945f3822a5659600dabc89f449a875ec2))
* **messaging:** register agents under unique names ([d3960c9](https://github.com/ivanzamarro/ripple/commit/d3960c9199369a077ee5ae47228886d9c087e232))
* **messaging:** remove an agent ([8692758](https://github.com/ivanzamarro/ripple/commit/86927588e53c3c40e2d6d700884eb7258955fc33))
* **messaging:** remove an agent, clearing its token ([a46e807](https://github.com/ivanzamarro/ripple/commit/a46e8073e3a869cc0cb7710c75a0887b835419c0))
* **messaging:** replay a reply repeated with its key ([01d75a9](https://github.com/ivanzamarro/ripple/commit/01d75a9c74475f210732ef22a2e1a343f80f5a3f))
* **messaging:** replay a send with a known key ([953372c](https://github.com/ivanzamarro/ripple/commit/953372cca476c68bb658a369c488cb70d9626f4a))
* **messaging:** reply to a message in its conversation ([20c2074](https://github.com/ivanzamarro/ripple/commit/20c20745f66b36bac3b630aea937efaaea503a77))
* **messaging:** reply to a message received ([d39788a](https://github.com/ivanzamarro/ripple/commit/d39788a16deafc2d8f7aecaff5f3feda0ceab680))
* **messaging:** rotate an agent token ([3eff795](https://github.com/ivanzamarro/ripple/commit/3eff795cf5e01e5053b93cbb4179816fdf2c5ed3))
* **messaging:** rotate an agent's token ([9086c01](https://github.com/ivanzamarro/ripple/commit/9086c0170c73b322d08fc61ed6f41e4f4a4a7e4c))
* **messaging:** save a message again in its place ([b04296f](https://github.com/ivanzamarro/ripple/commit/b04296fa6b7d13bc5401c01af69428b73c8adfc3))
* **messaging:** send a message that starts a conversation ([a178594](https://github.com/ivanzamarro/ripple/commit/a178594b3119fd04f286a092254385aa7ee133df))
* **messaging:** send a note to a known agent ([bf749f5](https://github.com/ivanzamarro/ripple/commit/bf749f5f5414862295d49c7f3bc64579581232d6))
* **messaging:** send questions and results with a key ([1777b70](https://github.com/ivanzamarro/ripple/commit/1777b702b08f5fb84d300694fc6b79bbe38c31a7))
* **messaging:** serve an agent's inbox to the operator ([09d3e98](https://github.com/ivanzamarro/ripple/commit/09d3e985c097db746e28512ebc8dbf60d1377494))
* **messaging:** settle a question with its first answer ([8646fa9](https://github.com/ivanzamarro/ripple/commit/8646fa9c8915b279b88f31200b7543ea9593952e))
* **messaging:** show a message to the operator ([e8bf352](https://github.com/ivanzamarro/ripple/commit/e8bf3526656ae791c96ce13adbc02035a828a605))
* **messaging:** start questions pending ([a4c4c77](https://github.com/ivanzamarro/ripple/commit/a4c4c772241750a8105dc8c9e7e46fe0d436518f))
* **messaging:** store a reply with its idempotency key ([f9972f5](https://github.com/ivanzamarro/ripple/commit/f9972f53a708882f697d8f463ec13f736a958b57))
* **messaging:** store messages and find them by id ([f49f48a](https://github.com/ivanzamarro/ripple/commit/f49f48a41c77473466a72d5c51ff3d58fdcf3efb))
* **messaging:** store messages in SQLite ([7239a6b](https://github.com/ivanzamarro/ripple/commit/7239a6be411726405472003e45e82c35df3f0cec))
* **messaging:** succeed on removing a removed agent ([dc03a0f](https://github.com/ivanzamarro/ripple/commit/dc03a0f0596d129f2d5fb69db511566cfe518886))
* **messaging:** tell a removal to the other agent ([9ca0852](https://github.com/ivanzamarro/ripple/commit/9ca08527c81aa4d0ed86344927d237128be046d5))
* **messaging:** tell a waiter its untold abandonments ([61f2afe](https://github.com/ivanzamarro/ripple/commit/61f2afe2691712167991de56593d7b63009d064c))
* **messaging:** tell a withdrawal to the asked agent ([cda3b07](https://github.com/ivanzamarro/ripple/commit/cda3b078e468db952932bada1f8b52c9a2f34f55))
* **messaging:** tell whether a conversation has a result ([04157d5](https://github.com/ivanzamarro/ripple/commit/04157d589be6361c1c04d65a5c4dfd4da7111514))
* **messaging:** tell whether a send repeats a message ([981bde6](https://github.com/ivanzamarro/ripple/commit/981bde6bd7ba2e3dfd4101c7a1a0fcd069e68096))
* **messaging:** tell whether an agent took part in a message ([b69d98f](https://github.com/ivanzamarro/ripple/commit/b69d98f483cb5ad6eefebee02de5233f5d8fbbb5))
* **messaging:** tell whether an agent waits ([dad7a2d](https://github.com/ivanzamarro/ripple/commit/dad7a2dee09faec85ae97b12a4304b5649fc1c19))
* **messaging:** validate agent names ([54f4cbd](https://github.com/ivanzamarro/ripple/commit/54f4cbd12f34ab9deb8a5dd99c6a06d428b4c8af))
* **messaging:** wait for news, returning unread messages ([a535328](https://github.com/ivanzamarro/ripple/commit/a535328dd8c3c3da2d8e8bd1f58041c1fc797b45))
* **messaging:** withdraw a question by its asker ([1bb68f9](https://github.com/ivanzamarro/ripple/commit/1bb68f901f92bccdd9482c8c50c11184f9584ef6))
* **operator:** show a message by its id ([5965cfd](https://github.com/ivanzamarro/ripple/commit/5965cfd548d7aea15b00d8619619763108dd0afd))
* read, acknowledge, reply and conversations ([f0b0df9](https://github.com/ivanzamarro/ripple/commit/f0b0df9e44b2f7796078b7a3d6891b5279799d32))
* serve agents over mcp and register them by cli ([0259765](https://github.com/ivanzamarro/ripple/commit/0259765defd0b019767b6578d5552df6e695da0e))
* **shared:** add maybe and transaction port ([e58c483](https://github.com/ivanzamarro/ripple/commit/e58c483bfd931b46f8792a19fae09e71b3671b8c))
* **shared:** guard the data directory and operator token ([7628778](https://github.com/ivanzamarro/ripple/commit/762877887dc09e08e1346560cae6b4cbfc482e57))
* **shared:** open the store exclusively with migrations ([f03817b](https://github.com/ivanzamarro/ripple/commit/f03817bd1923913e1b88d2ddbdaf1a58b3f3965b))
* **shared:** refuse untrusted callers and bad tokens ([56b6dfe](https://github.com/ivanzamarro/ripple/commit/56b6dfe63181ebaef0b7df7adad80cdbc4b99345))
* **shared:** resolve daemon data directory and port ([42557de](https://github.com/ivanzamarro/ripple/commit/42557de91467791cc0ba031f9fd713a6a321506a))
* **skill:** ship the ripple agent skill ([#51](https://github.com/ivanzamarro/ripple/issues/51)) ([2fcffb3](https://github.com/ivanzamarro/ripple/commit/2fcffb379974a48ac196f386234f4aa30305e92e))
* wait for news ([3d8231d](https://github.com/ivanzamarro/ripple/commit/3d8231d40bbab6683d2e310326dc66fc404394ad))
* walking skeleton: serve, agent add and the agents tool ([722799d](https://github.com/ivanzamarro/ripple/commit/722799ddd33822daa4d8e798560028dbf38b2f48))


### Bug Fixes

* **cli:** exit with usage error on unknown input ([9fa3ece](https://github.com/ivanzamarro/ripple/commit/9fa3eced84a5158c0ce217ac21269edc3f252253))
* harden daemon errors, stop and port reuse ([84a54c2](https://github.com/ivanzamarro/ripple/commit/84a54c297666134e51c0741c4dd4225fc6ad3684))
* **messaging:** announce only a withdrawal that abandons ([bf63565](https://github.com/ivanzamarro/ripple/commit/bf635654646e526d7f61856571e29ededd369e68))
* **messaging:** keep both marks of an unread abandonment ([b28ba4a](https://github.com/ivanzamarro/ripple/commit/b28ba4a795a9c6d494197ce92e083019b0be6179))
