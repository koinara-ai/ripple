# Changelog

## [0.6.1](https://github.com/ivanzamarro/ripple/compare/v0.6.0...v0.6.1) (2026-12-12)


### 🐛 Bug fixes

* **cli:** send the operator token only to its daemon ([#367](https://github.com/ivanzamarro/ripple/issues/367)) ([bcd05c2](https://github.com/ivanzamarro/ripple/commit/bcd05c20cf40663dad2c88f02c3a74cc27082040))
* write the skill one safe way in install and apply ([#359](https://github.com/ivanzamarro/ripple/issues/359)) ([1e2d1c7](https://github.com/ivanzamarro/ripple/commit/1e2d1c7204c38881e1cfc5a55b6ccb273b7e6a8f))

## [0.6.0](https://github.com/ivanzamarro/ripple/compare/v0.5.0...v0.6.0) (2026-12-12)


### ✨ Features

* watch the conversations between agents ([#311](https://github.com/ivanzamarro/ripple/issues/311)) ([489c355](https://github.com/ivanzamarro/ripple/commit/489c35509593074f955d6ec0c2be27d0f2d8c5ac))


### 🐛 Bug fixes

* **config:** keep a rotated token on a lost answer or signal ([#322](https://github.com/ivanzamarro/ripple/issues/322)) ([7a99b30](https://github.com/ivanzamarro/ripple/commit/7a99b305cde8b8de5469073f004d8a0baee465a4))
* refuse a write whose token went stale ([#328](https://github.com/ivanzamarro/ripple/issues/328)) ([f3109f6](https://github.com/ivanzamarro/ripple/commit/f3109f6c5745823b31583ba83d8e1304628bd5db))
* settle every Herdr call and close them on a stop ([#339](https://github.com/ivanzamarro/ripple/issues/339)) ([537478a](https://github.com/ivanzamarro/ripple/commit/537478a0e5f477c8774a8093e93e29d3e050f5cd))


### 📚 Documentation

* call the tools from your own code ([#338](https://github.com/ivanzamarro/ripple/issues/338)) ([5afacbe](https://github.com/ivanzamarro/ripple/commit/5afacbe496f9aafe824ccde788e115ae95283428))
* correct wake logging and Windows install ([#342](https://github.com/ivanzamarro/ripple/issues/342)) ([ebb8ba9](https://github.com/ivanzamarro/ripple/commit/ebb8ba92baa639492561991fbd5e416af389ce42))
* record the 0.5.0 release on the site ([#318](https://github.com/ivanzamarro/ripple/issues/318)) ([4534eea](https://github.com/ivanzamarro/ripple/commit/4534eea9c8e64c5d37d3adb304f66f29da56d443))

## [0.5.0](https://github.com/ivanzamarro/ripple/compare/v0.4.0...v0.5.0) (2026-12-12)


### ✨ Features

* wake Claude Code through its inbox socket ([#310](https://github.com/ivanzamarro/ripple/issues/310)) ([d1a87c6](https://github.com/ivanzamarro/ripple/commit/d1a87c602e412505a49c5466eeec60e5d5b95c0f))


### 🐛 Bug fixes

* set the /mcp idle timeout after authentication ([#299](https://github.com/ivanzamarro/ripple/issues/299)) ([e9fd462](https://github.com/ivanzamarro/ripple/commit/e9fd462178a45d24e74ff157df34da9d9d0b2dad))


### 📚 Documentation

* record the whole-codebase audit of 2026-12-11 ([#290](https://github.com/ivanzamarro/ripple/issues/290)) ([d4076e2](https://github.com/ivanzamarro/ripple/commit/d4076e2b2f6edaa3b2917335fbd29f7dc4d1f1ee))
* research how each harness can be woken ([#293](https://github.com/ivanzamarro/ripple/issues/293)) ([758eaf9](https://github.com/ivanzamarro/ripple/commit/758eaf92bc028234f8bdb87ed6d9ea9dce365bb6))

## [0.4.0](https://github.com/ivanzamarro/ripple/compare/v0.3.0...v0.4.0) (2026-12-11)


### ✨ Features

* **config:** add omp; set up real runs with apply ([#212](https://github.com/ivanzamarro/ripple/issues/212)) ([4e6e182](https://github.com/ivanzamarro/ripple/commit/4e6e18251974dbdb4cf49ef3dc89b19ba7922ad5))
* **skill:** search messages by text, sender and kind ([#146](https://github.com/ivanzamarro/ripple/issues/146)) ([03b7336](https://github.com/ivanzamarro/ripple/commit/03b7336a21d98e12b3f3753e1aea8172c0eea4c0))

## [0.3.0](https://github.com/ivanzamarro/ripple/compare/v0.2.0...v0.3.0) (2026-12-11)


### ✨ Features

* **config:** ripple.toml, config check and apply ([#136](https://github.com/ivanzamarro/ripple/issues/136)) ([a97c69b](https://github.com/ivanzamarro/ripple/commit/a97c69bb7a8cfa6aac341b177f82a01fdac67ad0))
* send one message to several agents ([#154](https://github.com/ivanzamarro/ripple/issues/154)) ([2b7a5df](https://github.com/ivanzamarro/ripple/commit/2b7a5df1103a5fbfd235845b0ba7c026222a3d7f))
* show whether an agent is there ([#131](https://github.com/ivanzamarro/ripple/issues/131)) ([2fd6535](https://github.com/ivanzamarro/ripple/commit/2fd65350d56aa92ae0fad79b145153b22da835fc))


### 🐛 Bug fixes

* index each agent's news and measure the load ([#204](https://github.com/ivanzamarro/ripple/issues/204)) ([7626dab](https://github.com/ivanzamarro/ripple/commit/7626dab4725201d8b03a70a4cb73579edb1004f8))
* **skill:** follow only the pointer, reach the agent meant ([#181](https://github.com/ivanzamarro/ripple/issues/181)) ([9f195b8](https://github.com/ivanzamarro/ripple/commit/9f195b88dcee610f9d579a0870591983b7835e6a))


### 📚 Documentation

* decide how Ripple ships as a harness plugin ([#143](https://github.com/ivanzamarro/ripple/issues/143)) ([8a97133](https://github.com/ivanzamarro/ripple/commit/8a9713357082f52cac35668ca494f1918d945ed2))
* design message hooks in ADR 0025 ([#161](https://github.com/ivanzamarro/ripple/issues/161)) ([0cc2481](https://github.com/ivanzamarro/ripple/commit/0cc2481b817d9344363feafb0324567943847be9))
* keep the site's release and verified claims true ([#199](https://github.com/ivanzamarro/ripple/issues/199)) ([806612f](https://github.com/ivanzamarro/ripple/commit/806612f35a18558c69a8f566eab02cb2e2076346))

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

* add a clock port and the system clock ([5c5d1a6](https://github.com/ivanzamarro/ripple/commit/5c5d1a63d60953151eaa3479fd78de1cdb3ab2ce))
* **cli:** add ripple inspect message ([8acec5f](https://github.com/ivanzamarro/ripple/commit/8acec5fe918198c823abf0d8193051e754714ebb))
* **cli:** follow next_cursor when inspecting an inbox ([336de1d](https://github.com/ivanzamarro/ripple/commit/336de1d2f501ae9029df2ad921ad8fd20b0c2cf7))
* **cli:** format listings as aligned columns ([8c25691](https://github.com/ivanzamarro/ripple/commit/8c25691438e2f97495bdbd85cdd14dae1bc71608))
* **cli:** inspect an agent's inbox ([bea9aa2](https://github.com/ivanzamarro/ripple/commit/bea9aa2cbe6a748746987bdd7e41e94f71df38ab))
* **cli:** list agents with their status ([881e406](https://github.com/ivanzamarro/ripple/commit/881e4064b10b82b92ebeba526c0d06300bebcfd1))
* **cli:** print version with --version ([ed8737f](https://github.com/ivanzamarro/ripple/commit/ed8737fe72783616e8b31b0423db0f0cf4963d52))
* **cli:** read counts, flags and lists from answers ([b1d2b42](https://github.com/ivanzamarro/ripple/commit/b1d2b4246412b9575ebfd7af97a1b267d15b48c9))
* **cli:** read optional fields from answers ([48e9881](https://github.com/ivanzamarro/ripple/commit/48e98815143ed306ccbb6c53627bc32024fdcdc9))
* **cli:** remove an agent ([45ad811](https://github.com/ivanzamarro/ripple/commit/45ad81104e5c1bafc9773bbc5627ee2216ba8adf))
* **cli:** rotate an agent token ([c186a27](https://github.com/ivanzamarro/ripple/commit/c186a27ca3aeb8554dd23a133ba36240238f1840))
* **daemon:** end every wait with no news on stop ([bb24192](https://github.com/ivanzamarro/ripple/commit/bb24192933ec07dc9e070a69df196e06b73b09c7))
* manage agents, send messages and list inboxes ([c6252ca](https://github.com/ivanzamarro/ripple/commit/c6252ca3caa199a3abebd96d0f6d6d0d704c8753))
* **mcp:** add the acknowledge tool ([3b52a62](https://github.com/ivanzamarro/ripple/commit/3b52a625f85114ed4e53d34a09e23b7f09ef3f97))
* **mcp:** add the conversations tool ([5bba359](https://github.com/ivanzamarro/ripple/commit/5bba359da0d35649c6b853960806804919949dd0))
* **mcp:** add the questions tool ([da996b5](https://github.com/ivanzamarro/ripple/commit/da996b59e936f22a492235510a60a12fc4736243))
* **mcp:** add the read tool ([a6cb911](https://github.com/ivanzamarro/ripple/commit/a6cb9114b0873c7c6db2314131d2011182f9d786))
* **mcp:** add the reply tool ([9c1e11d](https://github.com/ivanzamarro/ripple/commit/9c1e11d8ba34afc754d2dd11440eb48621e14e43))
* **mcp:** add the send and inbox tools ([190b737](https://github.com/ivanzamarro/ripple/commit/190b73742ff7b22bac4ba6429417f00f23faa47b))
* **mcp:** add the wait tool ([de18973](https://github.com/ivanzamarro/ripple/commit/de189738f93e31a9a40f123ccf810dc4244c6403))
* **mcp:** add the withdraw tool ([5f68776](https://github.com/ivanzamarro/ripple/commit/5f68776d935e01ddfc599a11395097b4aa5d0a8b))
* **mcp:** read a list of text arguments ([c08d167](https://github.com/ivanzamarro/ripple/commit/c08d1673ee393b5b2be124e90066829652573ce9))
* **mcp:** read an optional number argument ([3c767c1](https://github.com/ivanzamarro/ripple/commit/3c767c1556cdbf9a0e8657c0ec68e07a4b2b83be))
* **mcp:** read text arguments by name ([c0fdb97](https://github.com/ivanzamarro/ripple/commit/c0fdb97b8ca615b1ef981fad00fbd8e6b6cfbfba))
* **mcp:** take an idempotency key on reply ([7778245](https://github.com/ivanzamarro/ripple/commit/77782451a3fd1742efd7dd84b342fdd4ae0d0273))
* **messaging:** abandon a question on an agent removal ([718bdbb](https://github.com/ivanzamarro/ripple/commit/718bdbb0244cc78e8595fc9c26f6c2ba1a572518))
* **messaging:** abandon only a pending question ([65d2a07](https://github.com/ivanzamarro/ripple/commit/65d2a07b4610cc85dd9f153df54a34fc7cfb7741))
* **messaging:** abandon pending questions on removal ([0865d66](https://github.com/ivanzamarro/ripple/commit/0865d6660ce3de896bf50c8377d67e6913a9f53a))
* **messaging:** acknowledge all named messages or none ([e731f43](https://github.com/ivanzamarro/ripple/commit/e731f4346564686cb9da48359391894deec22702))
* **messaging:** acknowledge message by its recipient ([b32bd9a](https://github.com/ivanzamarro/ripple/commit/b32bd9a1c10bd2dd72dbdd37ac37404922a1014e))
* **messaging:** acknowledge the message replied to ([44ae442](https://github.com/ivanzamarro/ripple/commit/44ae4425c520c6cef3ed759eec9cdf26a599203d))
* **messaging:** acknowledge the messages named ([282c666](https://github.com/ivanzamarro/ripple/commit/282c666460b170d69a4ce66703a4beb2710abd62))
* **messaging:** add conversation entity ([7f3cf46](https://github.com/ivanzamarro/ripple/commit/7f3cf46eb7c2c9f5064ee054c1cd06ce72eb37f0))
* **messaging:** add idempotency keys ([c7a356a](https://github.com/ivanzamarro/ripple/commit/c7a356aae63664e62993ba51da263cc069fb2b00))
* **messaging:** add message ids value object ([8eb913b](https://github.com/ivanzamarro/ripple/commit/8eb913ba8ede14ab1f8ee2ed139094ff0ab41cfe))
* **messaging:** add message kinds ([de3ab1c](https://github.com/ivanzamarro/ripple/commit/de3ab1c6a636c1cfd74c73aa52ba09a7f2d2b3f9))
* **messaging:** add plain-text message bodies ([0c156f9](https://github.com/ivanzamarro/ripple/commit/0c156f9f6ba6f8f3f4cfc27d1b4c3ce51061f174))
* **messaging:** add random message ids ([f7bdc6a](https://github.com/ivanzamarro/ripple/commit/f7bdc6a80c382fa3f7631b4ea0e0f97c15dd348f))
* **messaging:** add the silent notifier ([5632d6f](https://github.com/ivanzamarro/ripple/commit/5632d6f444906635f26c2a036e736b9b2ae309b2))
* **messaging:** add the withdraw question use case ([8a1c00e](https://github.com/ivanzamarro/ripple/commit/8a1c00e1b434336c00b10befe58715b1a9066fdb))
* **messaging:** add unread batch domain service ([820eedf](https://github.com/ivanzamarro/ripple/commit/820eedfac5a3b1e7417b871816fa4952112e5783))
* **messaging:** announce a removal's abandonments ([dd7a5a6](https://github.com/ivanzamarro/ripple/commit/dd7a5a6715c56c2a4db762f7f1d16e5e9d02ebcf))
* **messaging:** announce a reply to its recipient ([5410ea9](https://github.com/ivanzamarro/ripple/commit/5410ea9bc1c0d53528e0ea26c04be5bbd820cb98))
* **messaging:** announce a send to its recipient ([87ab0b6](https://github.com/ivanzamarro/ripple/commit/87ab0b6dc39c66e892d7877f480352f81b93222e))
* **messaging:** announce a withdrawal to the asked agent ([10e6c5b](https://github.com/ivanzamarro/ripple/commit/10e6c5b56a67a4acea71854b0dc575d02c601b82))
* **messaging:** announce news to agents after commit ([b75aa6b](https://github.com/ivanzamarro/ripple/commit/b75aa6b2aea120ed7bd67866d751c4628e31e7da))
* **messaging:** authenticate agents by token ([7e0cb74](https://github.com/ivanzamarro/ripple/commit/7e0cb741b6f4ae47456cd5421c57ab142497f465))
* **messaging:** carry stable refusal codes ([c57f878](https://github.com/ivanzamarro/ripple/commit/c57f87884653c7b1907222d51d4185d6009eeb55))
* **messaging:** change nothing for a client that left ([3815bef](https://github.com/ivanzamarro/ripple/commit/3815bef028f5a174d0f7e5bb5ef932244c36505f))
* **messaging:** check that an agent holds a token ([13bee93](https://github.com/ivanzamarro/ripple/commit/13bee935d75eadd04beb6c1370d6e3a03b7a716d))
* **messaging:** count a conversation's open messages ([e2fc37c](https://github.com/ivanzamarro/ripple/commit/e2fc37c5f5e1a4f2aba4757efbf7a273b65ebb85))
* **messaging:** count a recipient's open messages ([68426fb](https://github.com/ivanzamarro/ripple/commit/68426fb821e21c3b801d53863677be3d8b91bb8c))
* **messaging:** count a recipient's unread messages ([fa0f5fa](https://github.com/ivanzamarro/ripple/commit/fa0f5fab63034df835160329298e5868c3e44fd0))
* **messaging:** count told abandonments in the budget ([17a03a9](https://github.com/ivanzamarro/ripple/commit/17a03a94d6d25a69caa676931ba8bf39133a5d86))
* **messaging:** create a kind for a reply ([c5e8ca2](https://github.com/ivanzamarro/ripple/commit/c5e8ca2a9e46afc46cc204240760d1e1d4fb3ca1))
* **messaging:** end a subscription at its deadline ([b15e568](https://github.com/ivanzamarro/ripple/commit/b15e5683d3cacda97434354e917c8e92570951ee))
* **messaging:** end a subscription when its client aborts ([7316863](https://github.com/ivanzamarro/ripple/commit/731686345880cbf8273437cf38d1aeb7b707f981))
* **messaging:** end a wait whose token was rotated ([121481f](https://github.com/ivanzamarro/ripple/commit/121481f2c47b300cd0616be3ca74772f8dcaf427))
* **messaging:** end a wait's subscription when it returns ([18245e2](https://github.com/ivanzamarro/ripple/commit/18245e2bee30492f502ba7218df09c681a15887a))
* **messaging:** end every wait when the daemon stops ([6580764](https://github.com/ivanzamarro/ripple/commit/658076455acdce152910e6514203ba2b53d87883))
* **messaging:** find a message by sender and key ([86372e3](https://github.com/ivanzamarro/ripple/commit/86372e3813cbbe044b62aac9400d937aee6ca5af))
* **messaging:** find a recipient's unread messages ([dcca7be](https://github.com/ivanzamarro/ripple/commit/dcca7be005540723f038315065889ed7f621bb28))
* **messaging:** find an agent's conversations ([070b873](https://github.com/ivanzamarro/ripple/commit/070b873a047bc46bf9b16fc93d1a52675c1d5a63))
* **messaging:** find an agent's conversations in SQLite ([8ff05db](https://github.com/ivanzamarro/ripple/commit/8ff05dbceb27631af47c38d349e1d017defdf6ac))
* **messaging:** find an agent's pending questions ([7526a20](https://github.com/ivanzamarro/ripple/commit/7526a209f720f3fce0e6bc5a8d265b6acd7284be))
* **messaging:** find an agent's untold abandonments ([08ecd89](https://github.com/ivanzamarro/ripple/commit/08ecd895bbb5385bba86e91bea1e46e10e2bc759))
* **messaging:** find conversation messages in SQLite ([42215c5](https://github.com/ivanzamarro/ripple/commit/42215c57549c7599cc49114e3ae65778bed47592))
* **messaging:** find the messages of a conversation ([1ce7c45](https://github.com/ivanzamarro/ripple/commit/1ce7c457efaa7958e96b566b365843f739b08974))
* **messaging:** find unread messages in SQLite ([a07b5e4](https://github.com/ivanzamarro/ripple/commit/a07b5e4ef1ad1893aa1cafec09653bcdbfec2299))
* **messaging:** give a wait a deadline ([b4b3e20](https://github.com/ivanzamarro/ripple/commit/b4b3e205e0eb275d352c868dbdfec8223cc13106))
* **messaging:** hold a wait until news arrives ([8539a8d](https://github.com/ivanzamarro/ripple/commit/8539a8ddc694e1bce6eda882e452894b03902fc7))
* **messaging:** issue and hash agent tokens ([bc542e4](https://github.com/ivanzamarro/ripple/commit/bc542e4cf0d7927d4f4e62d8da5b0f5714ecb930))
* **messaging:** judge a reply repeated by its content ([6192778](https://github.com/ivanzamarro/ripple/commit/61927782af765e315f5a1d6b32575adec42b3a43))
* **messaging:** keep a message's idempotency key ([54fd108](https://github.com/ivanzamarro/ripple/commit/54fd1081fd61a7300cf34a30debc4aa948414736))
* **messaging:** keep a read within its budget ([d86fbe8](https://github.com/ivanzamarro/ripple/commit/d86fbe8c96a023a8b259be63da41952571837256))
* **messaging:** keep an abandoned question on withdraw ([6fd2a79](https://github.com/ivanzamarro/ripple/commit/6fd2a7918b133657568dbc8df97234bce0900662))
* **messaging:** keep the idempotency key of a reply ([4149ef2](https://github.com/ivanzamarro/ripple/commit/4149ef26fe3933fcdb724c84cc126934d2456b5a))
* **messaging:** let a failed notification change nothing ([b778b7b](https://github.com/ivanzamarro/ripple/commit/b778b7b0c488c080f6350a29ccee7630bcc603fa))
* **messaging:** list 50 questions of each, counting more ([60baa88](https://github.com/ivanzamarro/ripple/commit/60baa88ece07a74d73d8af541256fe7819e5be35))
* **messaging:** list a recipient's open messages ([3c483c1](https://github.com/ivanzamarro/ripple/commit/3c483c1e04e603a7a04d859fdb8c69ed2f607cb0))
* **messaging:** list agents with their status ([e3b405a](https://github.com/ivanzamarro/ripple/commit/e3b405ac59a84558d06466d2570caf8f0d05e827))
* **messaging:** list an agent's conversations ([b32e7ef](https://github.com/ivanzamarro/ripple/commit/b32e7efa52e30d19985a6e1d41bd3c86ae4e2e54))
* **messaging:** list an agent's open messages ([e319cf4](https://github.com/ivanzamarro/ripple/commit/e319cf4712cc3fc512570d7fc1694124a93fa939))
* **messaging:** list named messages not returned ([0ef9517](https://github.com/ivanzamarro/ripple/commit/0ef9517fdfc0d484aca85f3741757e25173e7472))
* **messaging:** list the messages of a conversation ([9d42678](https://github.com/ivanzamarro/ripple/commit/9d42678fd105baac61b22dfa0090d90ea6dd2728))
* **messaging:** list the pending questions of an agent ([e103bde](https://github.com/ivanzamarro/ripple/commit/e103bde8f8baa363b7c255a59f90044fc10ef92c))
* **messaging:** map a message with its body ([39bd438](https://github.com/ivanzamarro/ripple/commit/39bd438022451a4d4a953d61311379b1ea7ff6a7))
* **messaging:** mark message read by its recipient ([c408398](https://github.com/ivanzamarro/ripple/commit/c408398ecdc73f72b1ab4e2124df159ef7166c75))
* **messaging:** name the other agent of a conversation ([4250541](https://github.com/ivanzamarro/ripple/commit/42505416fc14202e07a2db96f979da0463f9799c))
* **messaging:** page an inbox 100 messages at a time ([18390e4](https://github.com/ivanzamarro/ripple/commit/18390e4118d69035e9b356343a000f672c255e02))
* **messaging:** page conversation messages by 100 ([950133c](https://github.com/ivanzamarro/ripple/commit/950133c6f84497e40823c516afafc63d187bd953))
* **messaging:** page conversations 50 at a time ([f1ce3a2](https://github.com/ivanzamarro/ripple/commit/f1ce3a2c16aa03e3042b10d85a276f62a2367f00))
* **messaging:** page open messages after a message ([e18e1a6](https://github.com/ivanzamarro/ripple/commit/e18e1a6fb09603979ca6b474c37259095457795d))
* **messaging:** persist agents in sqlite ([fda3ba3](https://github.com/ivanzamarro/ripple/commit/fda3ba3d6d89c84ab84ee58e131916278489747c))
* **messaging:** questions, withdraw and reply retries ([c8bc008](https://github.com/ivanzamarro/ripple/commit/c8bc008ff27b2fff0fcb0feaa8f5edc4e5d772d7))
* **messaging:** raise an agent's signal on rotation ([97f9799](https://github.com/ivanzamarro/ripple/commit/97f9799076d2a5050d2f26f75bce5f2bdbbef2c5))
* **messaging:** read a text as a possible agent name ([6dff5bd](https://github.com/ivanzamarro/ripple/commit/6dff5bda45c771cfd6a9fb26b5c7ebddaa4459cf))
* **messaging:** read the messages named by id ([71204a6](https://github.com/ivanzamarro/ripple/commit/71204a6961e7762398485970f5c86af7e18f4d8f))
* **messaging:** read the oldest unread messages ([3e129db](https://github.com/ivanzamarro/ripple/commit/3e129dbedc1aaf1fca5f861d2ffd678ff4c4ee2e))
* **messaging:** rebuild a message with every state ([3d95dcd](https://github.com/ivanzamarro/ripple/commit/3d95dcdcd57f882f5d0d7b0fcb7d33ac23afe555))
* **messaging:** record when an abandonment is told ([e1f159b](https://github.com/ivanzamarro/ripple/commit/e1f159bf8adf29bb7f8e664d6939fd424dedb868))
* **messaging:** refuse a cursor from another inbox ([2c36892](https://github.com/ivanzamarro/ripple/commit/2c368927703f7bc9d93bfdc27fe2f0764f464dbc))
* **messaging:** refuse a foreign conversation cursor ([0914476](https://github.com/ivanzamarro/ripple/commit/091447671dd5d90d8753a3b5502abb6e029943f6))
* **messaging:** refuse a foreign conversations cursor ([e93f9d0](https://github.com/ivanzamarro/ripple/commit/e93f9d044da69f8ea4624940110c1759ac741350))
* **messaging:** refuse a key reused for other content ([341d05b](https://github.com/ivanzamarro/ripple/commit/341d05b0d5a8ba28c6e350706500804d4b7c44fb))
* **messaging:** refuse a message to its own sender ([4b94521](https://github.com/ivanzamarro/ripple/commit/4b945217a19d14e6a0a28c047b226d74be4bee29))
* **messaging:** refuse a reply by the sender ([45553ea](https://github.com/ivanzamarro/ripple/commit/45553ea00fb9bde61e933b99b10a04eeecbceb65))
* **messaging:** refuse a reply to a removed agent ([3615a13](https://github.com/ivanzamarro/ripple/commit/3615a1365eac10d9f879eb6fdf54060f67aa14d2))
* **messaging:** refuse a second answer to a question ([75bf00f](https://github.com/ivanzamarro/ripple/commit/75bf00f4efb11a84b897ee7a31c84740dd347a9d))
* **messaging:** refuse a timeout outside 0 to 600 ([112c297](https://github.com/ivanzamarro/ripple/commit/112c297196573fbd43f9b5cf474c79b2693c6208))
* **messaging:** refuse a withdraw by the asked agent ([6cf2cb8](https://github.com/ivanzamarro/ripple/commit/6cf2cb8f8c3e5e29b275275904c0852dbe9a8da9))
* **messaging:** refuse acknowledgement by the sender ([dafdfa1](https://github.com/ivanzamarro/ripple/commit/dafdfa1510bc4e023109285545165b3134916906))
* **messaging:** refuse addresses with @ ([d34a7ae](https://github.com/ivanzamarro/ripple/commit/d34a7aed915c572050a12678e2be6e14d7129a03))
* **messaging:** refuse an answer after a removal ([ead8a75](https://github.com/ivanzamarro/ripple/commit/ead8a7514b397ad2902bac2459c36a7627becfe9))
* **messaging:** refuse an answer to a non-question ([e404297](https://github.com/ivanzamarro/ripple/commit/e404297bf2e589a88f285f9960fdcfe806d08371))
* **messaging:** refuse an answer to a withdrawn question ([85960d4](https://github.com/ivanzamarro/ripple/commit/85960d47229d696bae914f72e917941b267a8c80))
* **messaging:** refuse to read an unknown message ([ea4122e](https://github.com/ivanzamarro/ripple/commit/ea4122ead5b52479f244a532756f73f99b0b417a))
* **messaging:** refuse to remove an unknown agent ([66b339f](https://github.com/ivanzamarro/ripple/commit/66b339fee3aec77c41f9f7cfdfce23f5355020aa))
* **messaging:** refuse to rotate a removed agent ([f327474](https://github.com/ivanzamarro/ripple/commit/f3274746def0279dd81c5bbfad393c2c1d3df73d))
* **messaging:** refuse to rotate an unknown agent ([8911fda](https://github.com/ivanzamarro/ripple/commit/8911fdaf32987c56b11bd23b55b3bec9130067d8))
* **messaging:** refuse to send to a removed agent ([78df970](https://github.com/ivanzamarro/ripple/commit/78df9705c8996a38a2ea6b9866e79fda8b977b2e))
* **messaging:** refuse to show an unknown message ([0812196](https://github.com/ivanzamarro/ripple/commit/0812196e01194d69d2cd9b0cd31a1ce8303cf3dd))
* **messaging:** refuse to withdraw an answered question ([bd8ef25](https://github.com/ivanzamarro/ripple/commit/bd8ef257da40e9fd81af4879feb1d7f9bb674edb))
* **messaging:** register agents under unique names ([4d35cca](https://github.com/ivanzamarro/ripple/commit/4d35cca6176455614f9a6a9a128c6d2cc39b0d20))
* **messaging:** remove an agent ([e971f31](https://github.com/ivanzamarro/ripple/commit/e971f31309f480c140c91099e91369734ffd3348))
* **messaging:** remove an agent, clearing its token ([292cd6e](https://github.com/ivanzamarro/ripple/commit/292cd6e2e46ab49746211e5d3caa81c3c449f8df))
* **messaging:** replay a reply repeated with its key ([16eaadd](https://github.com/ivanzamarro/ripple/commit/16eaaddd4fc80178534236fad54483bfd4047b98))
* **messaging:** replay a send with a known key ([a5ee683](https://github.com/ivanzamarro/ripple/commit/a5ee6831aed50fbb00516390aa2e0af45d757ec0))
* **messaging:** reply to a message in its conversation ([8ee4ffb](https://github.com/ivanzamarro/ripple/commit/8ee4ffbd69a9327fb63b190caa6ddb9330c34246))
* **messaging:** reply to a message received ([b2ac67a](https://github.com/ivanzamarro/ripple/commit/b2ac67aa787f266bbc10248c2288ef1cb8ad76bd))
* **messaging:** rotate an agent token ([94c5c39](https://github.com/ivanzamarro/ripple/commit/94c5c39a24815dae5b932b25b7919cd260288862))
* **messaging:** rotate an agent's token ([f484efb](https://github.com/ivanzamarro/ripple/commit/f484efbfd7ff1873918f22394af628b59e09053d))
* **messaging:** save a message again in its place ([3d4fc7a](https://github.com/ivanzamarro/ripple/commit/3d4fc7a2b1d2937a0fb5f52aa648d37091aaf3fa))
* **messaging:** send a message that starts a conversation ([7b7906c](https://github.com/ivanzamarro/ripple/commit/7b7906c6afaab7593db347c4ab7050f23d6ee3a3))
* **messaging:** send a note to a known agent ([f294ce2](https://github.com/ivanzamarro/ripple/commit/f294ce25d2ff77bbd137b5fe7df6a63f45edc560))
* **messaging:** send questions and results with a key ([24f6943](https://github.com/ivanzamarro/ripple/commit/24f6943f628e180db3668c8659eb1f030e0c1866))
* **messaging:** serve an agent's inbox to the operator ([aab66d8](https://github.com/ivanzamarro/ripple/commit/aab66d826d72df82465d837b1c9b5c553633f40c))
* **messaging:** settle a question with its first answer ([d704bd2](https://github.com/ivanzamarro/ripple/commit/d704bd22f3abbcb438219e6afbc8d969ad6019ef))
* **messaging:** show a message to the operator ([8a5ebba](https://github.com/ivanzamarro/ripple/commit/8a5ebbabeb5a628b2efff38a310c5b12e295eb0e))
* **messaging:** start questions pending ([22657df](https://github.com/ivanzamarro/ripple/commit/22657dfe23843d8d8c838e8e6eb8d501dd798d52))
* **messaging:** store a reply with its idempotency key ([e2b8ce3](https://github.com/ivanzamarro/ripple/commit/e2b8ce3ad193ef3f5b88958c17f293c5b9dba993))
* **messaging:** store messages and find them by id ([1352f67](https://github.com/ivanzamarro/ripple/commit/1352f678326b2ada1434bbb7697768f8c2f2265b))
* **messaging:** store messages in SQLite ([0846e64](https://github.com/ivanzamarro/ripple/commit/0846e64eac0caa0b8200c4599f1282adad63a83f))
* **messaging:** succeed on removing a removed agent ([c507b2b](https://github.com/ivanzamarro/ripple/commit/c507b2b8538be42ed2aa8c2459a66b50577bbdb3))
* **messaging:** tell a removal to the other agent ([70a8011](https://github.com/ivanzamarro/ripple/commit/70a8011d4a3200d37a05551411c775522626ec39))
* **messaging:** tell a waiter its untold abandonments ([fbad1ed](https://github.com/ivanzamarro/ripple/commit/fbad1ed60056ee617c2186981e27cffe4391ce1f))
* **messaging:** tell a withdrawal to the asked agent ([e5bc61d](https://github.com/ivanzamarro/ripple/commit/e5bc61d8e55335a7cecd887cadcb00575c5e7086))
* **messaging:** tell whether a conversation has a result ([64a45e5](https://github.com/ivanzamarro/ripple/commit/64a45e50f6c6b06675e3d7714db158722ef6ec7c))
* **messaging:** tell whether a send repeats a message ([23adfa1](https://github.com/ivanzamarro/ripple/commit/23adfa11528390886ae42f861d9072cdb53464d1))
* **messaging:** tell whether an agent took part in a message ([2e3ec03](https://github.com/ivanzamarro/ripple/commit/2e3ec033eb35e4dc0b5dd5c6ef4fbe30fe338036))
* **messaging:** tell whether an agent waits ([24be9a4](https://github.com/ivanzamarro/ripple/commit/24be9a41ef6708e5be163e9ab382f1ff274020b6))
* **messaging:** validate agent names ([b231966](https://github.com/ivanzamarro/ripple/commit/b231966a4469d65e9cf87375681e82c982b41405))
* **messaging:** wait for news, returning unread messages ([1e5c083](https://github.com/ivanzamarro/ripple/commit/1e5c083911cfce2e77526b45e516f3268a3faf35))
* **messaging:** withdraw a question by its asker ([312db48](https://github.com/ivanzamarro/ripple/commit/312db48ee8fef7e6ca57bf5d4185eaaf7f62b057))
* **operator:** show a message by its id ([707ca64](https://github.com/ivanzamarro/ripple/commit/707ca64ab02ce687ee7ab7f8c3a03749d6231b25))
* read, acknowledge, reply and conversations ([06d26b8](https://github.com/ivanzamarro/ripple/commit/06d26b8eede29f5e06c09bd46d420f3cd925b8db))
* serve agents over mcp and register them by cli ([324d2b1](https://github.com/ivanzamarro/ripple/commit/324d2b1d180d25f41404dd47f5535b89e8e8b8e4))
* **shared:** add maybe and transaction port ([e1a1534](https://github.com/ivanzamarro/ripple/commit/e1a153432392d0c3ba410b09c95af904e3d6a07c))
* **shared:** guard the data directory and operator token ([a7ea422](https://github.com/ivanzamarro/ripple/commit/a7ea422f071b9407a32c195c0d120f0c18348db8))
* **shared:** open the store exclusively with migrations ([e03f8d1](https://github.com/ivanzamarro/ripple/commit/e03f8d13c156c4926187b838b03fe8a25e6ca5a1))
* **shared:** refuse untrusted callers and bad tokens ([f0ea632](https://github.com/ivanzamarro/ripple/commit/f0ea632810b40398bf94f823abdf17eadaed67fa))
* **shared:** resolve daemon data directory and port ([5cbef17](https://github.com/ivanzamarro/ripple/commit/5cbef170a03236559f1284b0cc73a206431ebf9e))
* **skill:** ship the ripple agent skill ([#51](https://github.com/ivanzamarro/ripple/issues/51)) ([15af0c9](https://github.com/ivanzamarro/ripple/commit/15af0c942b2a0cf56016e0726ae83da8b90e3a8d))
* wait for news ([68229bf](https://github.com/ivanzamarro/ripple/commit/68229bf2897d6b5c2d2e1eea88cf8f622832cb41))
* walking skeleton: serve, agent add and the agents tool ([7475669](https://github.com/ivanzamarro/ripple/commit/74756697116f8f23537cc3a6c9b7261f336dc376))


### Bug Fixes

* **cli:** exit with usage error on unknown input ([9312ce7](https://github.com/ivanzamarro/ripple/commit/9312ce7980c28ce7fba7a9e3ed6022f6d7626bc5))
* harden daemon errors, stop and port reuse ([94bede4](https://github.com/ivanzamarro/ripple/commit/94bede491d6468c030513a79736921632ed440e6))
* **messaging:** announce only a withdrawal that abandons ([810bdce](https://github.com/ivanzamarro/ripple/commit/810bdce5900b614a588676dbfc7d7f3b04cab7d4))
* **messaging:** keep both marks of an unread abandonment ([fd06216](https://github.com/ivanzamarro/ripple/commit/fd06216477485d7aa4307ee5256a78cdc18aa05a))
