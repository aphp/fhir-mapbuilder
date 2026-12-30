# Change Log

## [1.15.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.14.0...v1.15.0) (2026-12-30)


### Features

* add a command to restart the validation server ([02fa5d8](https://github.com/aphp/fhir-mapbuilder/commit/02fa5d81f69906a0ab5735b89c268c242e39aac8)), refs [#429](https://github.com/aphp/fhir-mapbuilder/issues/429)
* **extension:** complete the inputs of the group the cursor is in ([1ea7d7e](https://github.com/aphp/fhir-mapbuilder/commit/1ea7d7e99e7653ed803f8f433e832ed78ed10c7f)), refs [#404](https://github.com/aphp/fhir-mapbuilder/issues/404)
* start the server when a folder with FML files is opened ([3689fd9](https://github.com/aphp/fhir-mapbuilder/commit/3689fd9d4fe95d80ef92484cea5eba5407ddbc1f)), refs [#430](https://github.com/aphp/fhir-mapbuilder/issues/430)
* stop the validation server when no window uses it ([e955e5d](https://github.com/aphp/fhir-mapbuilder/commit/e955e5d38b51e0b57b54744d35e3d84bba2a7196)), refs [#428](https://github.com/aphp/fhir-mapbuilder/issues/428)


### Bug Fixes

* **deps:** bump tar from 8.2.1 to 8.2.2 in /vscode-extension ([5db918b](https://github.com/aphp/fhir-mapbuilder/commit/5db918b0dee8e4e92e9f5bc15e83d2d9580a17fd))
* **extension:** do not take an element named group for a group ([f3fcdcf](https://github.com/aphp/fhir-mapbuilder/commit/f3fcdcfd8046e8ab8e80a4ee9f3c45cf35f49a82))
* **extension:** extract the packages downloaded for completion ([ba31e0d](https://github.com/aphp/fhir-mapbuilder/commit/ba31e0d70b5f68648a11a5125f2a041812365318)), refs [#395](https://github.com/aphp/fhir-mapbuilder/issues/395)
* **extension:** keep the completion index going past an odd group ([035d921](https://github.com/aphp/fhir-mapbuilder/commit/035d92162f0a8596a9f7b7cb2bc37ad8998ea69d)), refs [#396](https://github.com/aphp/fhir-mapbuilder/issues/396)
* **extension:** notice within a second that the server is ready ([8b446a6](https://github.com/aphp/fhir-mapbuilder/commit/8b446a6a8e1422e6cf453c4bfcaf655e022e8d5d)), refs [#427](https://github.com/aphp/fhir-mapbuilder/issues/427)
* **extension:** offer to load the package for a FHIRPath evaluation ([4f6a605](https://github.com/aphp/fhir-mapbuilder/commit/4f6a605bbb66829d2adb22e54850bc72a3fa1b6b))
* **extension:** only log a package that completion cannot load ([4aa69fb](https://github.com/aphp/fhir-mapbuilder/commit/4aa69fb2e8649f65fa047d1570b184e7c8bbd691)), refs [#435](https://github.com/aphp/fhir-mapbuilder/issues/435)
* **extension:** parse the maps again when a command loads the package ([4bafdb8](https://github.com/aphp/fhir-mapbuilder/commit/4bafdb870b9015d68dcae9062e12e9868af73ed6)), refs [#399](https://github.com/aphp/fhir-mapbuilder/issues/399)
* **extension:** stop completion packages from growing at each update ([9b157e8](https://github.com/aphp/fhir-mapbuilder/commit/9b157e853fb290aad811391ee13d2dae72a615b0)), refs [#405](https://github.com/aphp/fhir-mapbuilder/issues/405)
* **extension:** validate the map open when the load command starts ([90b0218](https://github.com/aphp/fhir-mapbuilder/commit/90b02185292c515d71b51123a46206de7dab4acc))
* **validation:** name the missing type of a FHIRPath data file ([e12a4cc](https://github.com/aphp/fhir-mapbuilder/commit/e12a4ccc1970eca2edaa46413e97e7d85424977a))

## [1.14.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.13.3...v1.14.0) (2026-12-29)


### Features

* **extension:** add a command to evaluate a FHIRPath expression ([94bef5f](https://github.com/aphp/fhir-mapbuilder/commit/94bef5fe9202c21da0248aacca11879d5b1176b5))
* **extension:** offer to load the package of a missing definition ([a52acce](https://github.com/aphp/fhir-mapbuilder/commit/a52acce4364c59aec81d519a58c85420aae1b7f3)), refs [#377](https://github.com/aphp/fhir-mapbuilder/issues/377)
* **extension:** pick the variables of a FHIRPath expression in a list ([b16f37e](https://github.com/aphp/fhir-mapbuilder/commit/b16f37e8ec1d637af71ba7c1177fba387a45a46b))
* **extension:** report the findings on the transformation result ([90531d7](https://github.com/aphp/fhir-mapbuilder/commit/90531d78ba14ae54f553178579ef01654c548bb7))
* **extension:** show what a FHIRPath evaluation works on ([282c7e0](https://github.com/aphp/fhir-mapbuilder/commit/282c7e087c40db1aa77e0534767954c394aafb42)), refs [#390](https://github.com/aphp/fhir-mapbuilder/issues/390)
* **validation:** evaluate a FHIRPath expression on a data file ([56ab644](https://github.com/aphp/fhir-mapbuilder/commit/56ab644295116c934a62e233b6f0dd0cee3ed128))
* **validation:** infer the variables of a FHIRPath expression ([5333c0e](https://github.com/aphp/fhir-mapbuilder/commit/5333c0e567e3f4ce686c9806f718ea6d4cbebc46))
* **validation:** make the limits of a transformation configurable ([2201c68](https://github.com/aphp/fhir-mapbuilder/commit/2201c68f28a025d72a8b0fe1433517edacea243f))
* **validation:** tell which definitions a failed map lacks ([d03837a](https://github.com/aphp/fhir-mapbuilder/commit/d03837afd8d2763bfabb76e387225404494142c0)), refs [#377](https://github.com/aphp/fhir-mapbuilder/issues/377)
* **validation:** validate the transformation result of a run ([b49039b](https://github.com/aphp/fhir-mapbuilder/commit/b49039bb9164c7aafc3fce16a58fc6fc675b7c77))


### Bug Fixes

* **extension:** validate on the picked data file ([4a8f9d5](https://github.com/aphp/fhir-mapbuilder/commit/4a8f9d5b803eed077bf8b9412ce393b48797af12)), refs [#391](https://github.com/aphp/fhir-mapbuilder/issues/391)

## [1.13.3](https://github.com/aphp/fhir-mapbuilder/compare/v1.13.2...v1.13.3) (2026-12-28)


### Bug Fixes

* **deps:** bump matchbox-engine from 5.0.1 to 5.0.4 ([c9bd88f](https://github.com/aphp/fhir-mapbuilder/commit/c9bd88fc0f8d659acac8355d8de82d4c0f07fdb1))
* **deps:** bump the prod-minor-patch group ([777825c](https://github.com/aphp/fhir-mapbuilder/commit/777825c91f6c234951f3e483b588f3ec70b0a878))

## [1.13.2](https://github.com/aphp/fhir-mapbuilder/compare/v1.13.1...v1.13.2) (2026-12-21)


### Bug Fixes

* **deps:** bump health.matchbox:matchbox-engine ([79f3777](https://github.com/aphp/fhir-mapbuilder/commit/79f3777ab6646b54744a165ee2717e483e56f949))
* **deps:** bump org.springframework.boot:spring-boot-starter-parent ([a0c8b3b](https://github.com/aphp/fhir-mapbuilder/commit/a0c8b3b38f88f5f371fb684dbca1644d7712a211))
* **deps:** bump tar in /vscode-extension in the prod-minor-patch group ([0b9582e](https://github.com/aphp/fhir-mapbuilder/commit/0b9582e644f46bfa117fe0e67f01648da2f34a78))

## [1.13.1](https://github.com/aphp/fhir-mapbuilder/compare/v1.13.0...v1.13.1) (2026-12-14)


### Bug Fixes

* **deps:** bump io.modelcontextprotocol.sdk:mcp ([140bbdf](https://github.com/aphp/fhir-mapbuilder/commit/140bbdf38679618b65f392cbfef0305cd6a3af73))
* **deps:** bump tar in /vscode-extension in the prod-minor-patch group ([67507a4](https://github.com/aphp/fhir-mapbuilder/commit/67507a43aca0fade5bb8ee9f15068a8055e7e422))

## [1.13.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.12.1...v1.13.0) (2026-12-09)


### Features

* **extension:** offer the agent tools to VS Code and MCP clients ([a31854a](https://github.com/aphp/fhir-mapbuilder/commit/a31854a529187d80b2cc3fad946b51c6e5cf639b)), closes [#339](https://github.com/aphp/fhir-mapbuilder/issues/339)
* **extension:** pin the group diagram's inputs to its side columns ([657c20f](https://github.com/aphp/fhir-mapbuilder/commit/657c20f21592e68bce4c3d7d8cc28841d831600e)), closes [#336](https://github.com/aphp/fhir-mapbuilder/issues/336)
* **validation:** give the engine one owner and one lock ([2b90bcd](https://github.com/aphp/fhir-mapbuilder/commit/2b90bcd8e9ff559df77a80498ed03c4dd5c5f105)), closes [#340](https://github.com/aphp/fhir-mapbuilder/issues/340)
* **validation:** serve the agent tools over MCP ([7966bd8](https://github.com/aphp/fhir-mapbuilder/commit/7966bd8479139c12079ab1e6a07641a3eb930b68)), closes [#338](https://github.com/aphp/fhir-mapbuilder/issues/338)


### Bug Fixes

* **extension:** accept package paths that contain spaces ([7710bbe](https://github.com/aphp/fhir-mapbuilder/commit/7710bbe52e4467d2b198110f196a75433ca07218)), closes [#341](https://github.com/aphp/fhir-mapbuilder/issues/341)
* **validation:** give each validation run its own state ([da6a188](https://github.com/aphp/fhir-mapbuilder/commit/da6a18840dc0eb427a1015ca53788b90a837dd45)), closes [#337](https://github.com/aphp/fhir-mapbuilder/issues/337)
* **validation:** hold the engine lock for the whole startup load ([5e2ee86](https://github.com/aphp/fhir-mapbuilder/commit/5e2ee8610019cf15bb32f2b014ce6974e6d1d657))

## [1.12.1](https://github.com/aphp/fhir-mapbuilder/compare/v1.12.0...v1.12.1) (2026-12-07)


### Bug Fixes

* **deps:** bump the prod-minor-patch group across 1 directory with 3 updates ([247e547](https://github.com/aphp/fhir-mapbuilder/commit/247e5477cfda754992d6831bf5a159af463ed453))

## [1.12.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.11.0...v1.12.0) (2026-12-06)


### Features

* **extension:** join a map diagram's group calls to their arguments ([6fe1810](https://github.com/aphp/fhir-mapbuilder/commit/6fe18104eb31259c3d9bf12d71b1b89b1beab2d8))

## [1.11.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.10.0...v1.11.0) (2026-12-06)


### Features

* known issue with matchbox-engine 5.0, the map QA can report a false ERROR "The target context ... is not known at this point" on a variable declared on the extension of a cast choice target ([hapifhir/org.hl7.fhir.core#2934](https://github.com/hapifhir/org.hl7.fhir.core/issues/2934)), and a misleading "type parameter for copy" warning on plain copies from an untyped source ([hapifhir/org.hl7.fhir.core#2935](https://github.com/hapifhir/org.hl7.fhir.core/issues/2935)) ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8))
* **extension:** draw a diagram box per transform, fed by parameters ([6f84559](https://github.com/aphp/fhir-mapbuilder/commit/6f845597930a34f37e2bace5d64015e6beb5ca8b))
* **extension:** name map diagram boxes after the variables of the map ([253d965](https://github.com/aphp/fhir-mapbuilder/commit/253d96583bba2344ba2360130af7a72f63f6fcc6))
* run the validation server on matchbox-engine 5.0 ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8)), closes [#248](https://github.com/aphp/fhir-mapbuilder/issues/248)


### Bug Fixes

* /parse no longer sets contextType on targets, and engine error texts follow matchbox-engine 5.0 ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8))
* c() and cc() keep the display written in the map instead of the terminology's, and no longer add one ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8))
* **deps:** bump health.matchbox:matchbox-engine from 4.1.21 to 5.0.0 ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8))
* report a truncated map or an unclosed comment as an FML syntax error with its position ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8))
* the map QA now checks translate, cast, c, evaluate and truncate, and no longer reports Address as incompatible with Address ([5daf774](https://github.com/aphp/fhir-mapbuilder/commit/5daf77429ef4ac8684c90ea725383c2e655daab8))

## [1.10.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.9.2...v1.10.0) (2026-12-05)


### Features

* **extension:** add the map diagram session ([529d292](https://github.com/aphp/fhir-mapbuilder/commit/529d2927c16c2a2b0adffa3132250143e1a07c46))
* **extension:** add the map diagram webview script ([219e172](https://github.com/aphp/fhir-mapbuilder/commit/219e172a4e56751b1e8bf8a576af8139b57a7979))
* **extension:** add the map parse module ([31dce80](https://github.com/aphp/fhir-mapbuilder/commit/31dce800614950c38102eafd04564af1e38733c9)), closes [#312](https://github.com/aphp/fhir-mapbuilder/issues/312)
* **extension:** build the group diagram scene of a group ([1fed7d9](https://github.com/aphp/fhir-mapbuilder/commit/1fed7d931807b8091f70b347881bb75e35d1f401))
* **extension:** build the group overview scene of a map ([9a8fbff](https://github.com/aphp/fhir-mapbuilder/commit/9a8fbff8f2734be5af1f2fa31323b75e91eaf9c0))
* **extension:** locate a map diagram node in the FML text ([b8f1ac9](https://github.com/aphp/fhir-mapbuilder/commit/b8f1ac9767190b2f540000272985b7f5c4433ab9)), closes [#316](https://github.com/aphp/fhir-mapbuilder/issues/316)
* **extension:** open the map diagram to the side of an FML file ([47b6b7a](https://github.com/aphp/fhir-mapbuilder/commit/47b6b7a58cf241f18dc1b819b71d7ea319914c48))
* **extension:** paint a map diagram scene as SVG ([4f2bf84](https://github.com/aphp/fhir-mapbuilder/commit/4f2bf846445a4b2e852de26bf31960d527cfe4f1))
* **extension:** parse each map once and publish it to subscribers ([201eb8c](https://github.com/aphp/fhir-mapbuilder/commit/201eb8cfa6018ae5bbb46b1a834126def25819d9)), closes [#312](https://github.com/aphp/fhir-mapbuilder/issues/312)
* **extension:** return the parsed StructureMap from parseStructureMap ([06ff5b7](https://github.com/aphp/fhir-mapbuilder/commit/06ff5b79fa0ba9167d7c58c120df6c2b5abc2f27)), closes [#312](https://github.com/aphp/fhir-mapbuilder/issues/312)
* **extension:** save the SVG of the diagram shown ([fbf0490](https://github.com/aphp/fhir-mapbuilder/commit/fbf04901bd21e9e260d2a375bc805b84f7a65418))
* **validation:** answer the parsed StructureMap from /parse ([99383af](https://github.com/aphp/fhir-mapbuilder/commit/99383af649342e746a0897e81f9a8863467f8619)), closes [#312](https://github.com/aphp/fhir-mapbuilder/issues/312)


### Bug Fixes

* **extension:** draw implicit calls only for a declared source type ([81cb5fe](https://github.com/aphp/fhir-mapbuilder/commit/81cb5fe96ce81c8852917d7db370289405edd459))
* **extension:** keep a new map diagram readable ([b5bb740](https://github.com/aphp/fhir-mapbuilder/commit/b5bb740ed0b555f8cd7fc0574d8873ad7b9fed2c))
* **extension:** never show the old map while a new one parses ([dc93a53](https://github.com/aphp/fhir-mapbuilder/commit/dc93a5358d24f89c93675ee3ca06cc657b543458))
* **extension:** paint only numbers and escaped names in the diagram ([78494c7](https://github.com/aphp/fhir-mapbuilder/commit/78494c739707461d5956c48caa1c75630141ab59))
* **extension:** show a group diagram that fails to build as an error ([af10994](https://github.com/aphp/fhir-mapbuilder/commit/af109947ac63def974d00151fe101977cf7b3f3d))

## [1.9.2](https://github.com/aphp/fhir-mapbuilder/compare/v1.9.1...v1.9.2) (2026-12-02)


### Bug Fixes

* **deps:** bump tar from 7.5.24 to 8.0.2 in /vscode-extension ([33356b1](https://github.com/aphp/fhir-mapbuilder/commit/33356b1fcab86f362cad38c752870935da6c166e))
* **deps:** raise the minimatch and glob overrides past new CVEs ([5ac41ab](https://github.com/aphp/fhir-mapbuilder/commit/5ac41ab156ee1c98c357aa6bf352f1e3a7e0f6cc))
* extract FHIR packages with the tar 8 API ([8daa976](https://github.com/aphp/fhir-mapbuilder/commit/8daa976959080b1eea4a83b244ac24e53153f913))

## [1.9.1](https://github.com/aphp/fhir-mapbuilder/compare/v1.9.0...v1.9.1) (2026-11-30)


### Bug Fixes

* **deps:** bump org.springframework.boot:spring-boot-starter-parent ([0e26e5f](https://github.com/aphp/fhir-mapbuilder/commit/0e26e5f0d4b61aaa3304d6ac13a1b574ffd43e7a))

## [1.9.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.8...v1.9.0) (2026-11-30)


### Features

* accept Java 17 or later, with the server on Spring Boot 4.1 ([268c66c](https://github.com/aphp/fhir-mapbuilder/commit/268c66c4305f10023b959ea4eab548f92c9d32e9)), closes [#247](https://github.com/aphp/fhir-mapbuilder/issues/247)
* **extension:** ValidationServer owns the validation server lifecycle ([449686b](https://github.com/aphp/fhir-mapbuilder/commit/449686b1fd7ac4f3f51ba07b8205cbb0388dc4a4)), closes [#280](https://github.com/aphp/fhir-mapbuilder/issues/280)
* load IG package dependencies; validation findings may change ([c17c5e1](https://github.com/aphp/fhir-mapbuilder/commit/c17c5e1c29a1609ef8369180ed16e4740ce6a70a)), closes [#292](https://github.com/aphp/fhir-mapbuilder/issues/292)
* type the validation server errors as problem+json ([11fa323](https://github.com/aphp/fhir-mapbuilder/commit/11fa32308bb7c8aad345c05b6b4315ed7f6d967f)), closes [#284](https://github.com/aphp/fhir-mapbuilder/issues/284) [#288](https://github.com/aphp/fhir-mapbuilder/issues/288)


### Bug Fixes

* answer an engine Error as a 422 transformation problem ([323c348](https://github.com/aphp/fhir-mapbuilder/commit/323c348d48a178e8ba4d1d0c57fc1ec1450a54ad)), closes [#296](https://github.com/aphp/fhir-mapbuilder/issues/296)
* **deps:** bump tar in /vscode-extension in the prod-minor-patch group ([55ea1ee](https://github.com/aphp/fhir-mapbuilder/commit/55ea1eeb5364a2558b79bb316559705173808121))
* **extension:** stop the per-file toasts when the server cannot start ([46c2a44](https://github.com/aphp/fhir-mapbuilder/commit/46c2a4445f349ee7576dd37f507efc0a587ca819)), closes [#283](https://github.com/aphp/fhir-mapbuilder/issues/283)
* skip FHIR core and non-R4 packages among IG dependencies ([632c01d](https://github.com/aphp/fhir-mapbuilder/commit/632c01da3d3320af812491f1cb8781180b051d4c)), closes [#292](https://github.com/aphp/fhir-mapbuilder/issues/292)
* **validation:** keep the FML parser message in parse and compile errors ([a4a3bbf](https://github.com/aphp/fhir-mapbuilder/commit/a4a3bbf533dbf94bb445de72f50c5fdb6e1bc580)), closes [#286](https://github.com/aphp/fhir-mapbuilder/issues/286)
* write ruleDate as yyyy-MM-dd in output-qa.json ([5f0ec73](https://github.com/aphp/fhir-mapbuilder/commit/5f0ec73116aab70017a8c0254f434b33c847eed6)), closes [#297](https://github.com/aphp/fhir-mapbuilder/issues/297)

## [1.8.8](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.7...v1.8.8) (2026-11-25)


### Bug Fixes

* **validation:** load package terminology on Windows ([a60b95f](https://github.com/aphp/fhir-mapbuilder/commit/a60b95f6a4b0de2bf4038f7958a790cba49f1da3)), closes [#276](https://github.com/aphp/fhir-mapbuilder/issues/276)

## [1.8.7](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.6...v1.8.7) (2026-11-16)


### Bug Fixes

* **deps:** bump the prod-minor-patch group ([9317602](https://github.com/aphp/fhir-mapbuilder/commit/9317602b2a5ff41a07cb53e7eac7168ffc1249c2))

## [1.8.6](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.5...v1.8.6) (2026-11-09)


### Bug Fixes

* **deps:** bump axios in /vscode-extension in the prod-minor-patch group ([e18ac0d](https://github.com/aphp/fhir-mapbuilder/commit/e18ac0dc1fde34368582a540eae332a3aaf0e54f))
* **deps:** bump follow-redirects in /vscode-extension ([3354dbe](https://github.com/aphp/fhir-mapbuilder/commit/3354dbee73adb96b58529309dbed536ccc49f5f7))
* **deps:** bump io.opentelemetry:opentelemetry-bom ([d58d2f0](https://github.com/aphp/fhir-mapbuilder/commit/d58d2f0eca77fcc8eb6082eb0043a2e6f06a0324))
* **deps:** bump semver ([491e032](https://github.com/aphp/fhir-mapbuilder/commit/491e032ea596fe209ffa30ae4b09ed47c71422ba))

## [1.8.5](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.4...v1.8.5) (2026-10-27)


### Bug Fixes

* **deps:** override @azure/msal-node to 7.1.2 ([6036e0a](https://github.com/aphp/fhir-mapbuilder/commit/6036e0aec9fec97bafc1c43c0375247ad74f2608))
* **deps:** retarget serialize-javascript override to 7.1.4 ([64632ba](https://github.com/aphp/fhir-mapbuilder/commit/64632ba12b3928b4ef04a3a452924ebbb06edbc2))

## [1.8.4](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.3...v1.8.4) (2026-10-22)


### Bug Fixes

* **deps:** bump follow-redirects in /vscode-extension ([01b246d](https://github.com/aphp/fhir-mapbuilder/commit/01b246da1ade879bb2d722e8e864b34b2a814c77))
* **deps:** restore diff override in lockfile ([9a4a9f5](https://github.com/aphp/fhir-mapbuilder/commit/9a4a9f51ae7ed36f54a002138510b4d39391ad68))

## [1.8.3](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.2...v1.8.3) (2026-10-13)


### Bug Fixes

* **deps:** bump health.matchbox:matchbox-engine ([28306ba](https://github.com/aphp/fhir-mapbuilder/commit/28306baaa52cc5ef23f5b5b4e3ce8bde5a29b25d))
* **deps:** bump io.opentelemetry:opentelemetry-bom ([6d894ce](https://github.com/aphp/fhir-mapbuilder/commit/6d894ce814727284c8c2e7dbdf560191ea5c8e25))

## [1.8.2](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.1...v1.8.2) (2026-10-13)


### Bug Fixes

* **deps:** bump jackson to 2.21.7 for four CVEs ([191908a](https://github.com/aphp/fhir-mapbuilder/commit/191908a8c90a7ae1e301a43daa8ec8b2287353f6))

## [1.8.1](https://github.com/aphp/fhir-mapbuilder/compare/v1.8.0...v1.8.1) (2026-10-05)


### Bug Fixes

* **ci:** merge Dependabot PRs with the AUTO_MERGE_TOKEN PAT ([c3d536a](https://github.com/aphp/fhir-mapbuilder/commit/c3d536ac73ea467edd6afc8aedeeba4d8e2319fd))
* **ci:** merge Dependabot PRs with the AUTO_MERGE_TOKEN PAT ([c9b003b](https://github.com/aphp/fhir-mapbuilder/commit/c9b003b522c0ce7c68d651c026fcde456dfbf8b9))
* **deps:** bump health.matchbox:matchbox-engine ([895503e](https://github.com/aphp/fhir-mapbuilder/commit/895503e7d5ff5c025a160289b2101d0df1828add))
* **deps:** bump health.matchbox:matchbox-engine from 4.1.17 to 4.1.20 in /fhir-mapbuilder-validation ([3e6c104](https://github.com/aphp/fhir-mapbuilder/commit/3e6c10429f3dc9c7812142142e4f007bd258e167))
* **deps:** restore diff override in lockfile ([6767bd5](https://github.com/aphp/fhir-mapbuilder/commit/6767bd5e5c0fa3ddd4c49d57285c7b7eb962b54d))

## [1.8.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.7.4...v1.8.0) (2026-09-20)


### Features

* **vscode:** tell the user when the server rejects the API token ([35b8b04](https://github.com/aphp/fhir-mapbuilder/commit/35b8b04c9ced35f31f055a9e5d9fcab1126f2b37))
* **vscode:** tell the user when the server rejects the API token ([98d8169](https://github.com/aphp/fhir-mapbuilder/commit/98d8169ef90b60f09cd130e7e4fa9f3001178654)), closes [#203](https://github.com/aphp/fhir-mapbuilder/issues/203)

## [1.7.4](https://github.com/aphp/fhir-mapbuilder/compare/v1.7.3...v1.7.4) (2026-09-20)


### Bug Fixes

* require an API token for the local validation server ([8bab2bc](https://github.com/aphp/fhir-mapbuilder/commit/8bab2bceac7a732d44b0c075685434a7fad9cfac))
* require an API token for the local validation server ([62cf964](https://github.com/aphp/fhir-mapbuilder/commit/62cf964ea53f64f406a6ab31bdd4f8b71c963dc8)), closes [#198](https://github.com/aphp/fhir-mapbuilder/issues/198)
* **validation:** listen on the loopback interface only ([d7fd57e](https://github.com/aphp/fhir-mapbuilder/commit/d7fd57ec15c90b1c97c3ca7cb700f1e0d8892fc3))
* **validation:** listen on the loopback interface only ([235c138](https://github.com/aphp/fhir-mapbuilder/commit/235c1382f42fe92f593f0868b89c0d76f533f511))

## [1.7.3](https://github.com/aphp/fhir-mapbuilder/compare/v1.7.2...v1.7.3) (2026-09-20)


### Bug Fixes

* **audit:** stop failing the weekly OSV job on findings ([6b70c59](https://github.com/aphp/fhir-mapbuilder/commit/6b70c5912afb1d911f4ee9656770acab0798d35b))
* **audit:** stop failing the weekly OSV job on findings ([e80d287](https://github.com/aphp/fhir-mapbuilder/commit/e80d287c5b80d6ff8c2bdf76b17bc7f59176cf33))

## [1.7.2](https://github.com/aphp/fhir-mapbuilder/compare/v1.7.1...v1.7.2) (2026-09-07)


### Bug Fixes

* **audit:** set GH_REPO so the open-issue job can reach gh ([88f46b9](https://github.com/aphp/fhir-mapbuilder/commit/88f46b9529d81049726a67890febaa594963312f))
* **audit:** set GH_REPO so the open-issue job can reach gh ([fa510c0](https://github.com/aphp/fhir-mapbuilder/commit/fa510c00efba49ece9d36b634562b668009dd837))

## [1.7.1](https://github.com/aphp/fhir-mapbuilder/compare/v1.7.0...v1.7.1) (2026-09-03)


### Build System

* force a 1.7.1 release to exercise the pipeline ([8cf60e2](https://github.com/aphp/fhir-mapbuilder/commit/8cf60e241105939f8757e81670648d84245bab03))

## [1.7.0](https://github.com/aphp/fhir-mapbuilder/compare/v1.6.0...v1.7.0) (2026-09-02)


### Documentation

* **ext:** record the bundled Matchbox 4.1.14 validation engine ([8b2836b](https://github.com/aphp/fhir-mapbuilder/commit/8b2836b9f17f995bcf2223fcabe00ef734f91666))

## 1.6.0 (2026-08-24)

Added

* `FhirMapBuilder.javaVmArgs` setting to pass extra JVM arguments (e.g. `-Xmx4g`) to the matchbox java process, to configure heap memory without patching the extension
* `vsce package` step in the test workflow, catching packaging issues (e.g. `@types/vscode`/`engines.vscode` mismatches) on every PR

Fixed

* Pinned `@types/vscode` back to `engines.vscode`'s minimum (1.91.0), fixing a `vsce package` failure introduced by an automated dependency bump

## 1.5.0 (2026-08-21)

Changed

* Bumped Matchbox dependency to 4.1.13 version
* Bumped hapi-fhir-core (org.hl7.fhir.r4/r5) to 6.10.0, resolving two security advisories (GHSA-7cmj-v6x8-frvv, GHSA-3653-68v6-rq57 — ReDoS in FHIRPath matches()/replaceMatches())
* Bumped commons-io to 2.22.0

Added

* Java build and test workflow in CI (previously only the VS Code extension was built/tested)
* Dependabot version-update configuration for the Maven and npm dependency ecosystems

## 1.4.0 (2026-04-05)

Changed

* Bumped Matchbox dependency to 4.1.1 version


## 1.3.0 (2026-03-31)

Changed

* Bumped Matchbox dependency to 4.0.20 version
* Bumped the Spring Boot dependency to 3.5.13 version to reduce technical debt


## 1.2.0 (2025-12-10)

Changed

* Bumped Matchbox dependency to latest version to improved FHIR mapping capabilities
* Bumped the Spring Boot dependency to the latest version to reduce technical debt

## 1.1.0 (2025-09-01)

Added

* Support for configurable Java executable path to improve compatibility across different Java installations

Changed

* Bumped Matchbox dependency to latest version for improved FHIR mapping capabilities
* Updated FHIR validator to latest version for better validation accuracy and performance

## 1.0.4 (2025-06-04)

* Fix [issue-17](https://github.com/aphp/fhir-mapbuilder/issues/17): cross-platform fix

## 1.0.3 (2025-04-24)

* Fix publish git workflow

## 1.0.2 (2025-04-24)

* Fix publish git workflow
* Fix broken URLs in the documentation.

## 1.0.1 (2025-04-23)

* VSCode extension documentation changes
* Fix broken URLs in the documentation.

## 1.0.0 (2025-04-07)

* Parse .fml files and/or load the IG package when an add or change event occurs.
* Refactoring: call fhir-mapbuilder-validation via REST requests and optimized.
* Added a new command to validate the StructureMap and edit test parameters.
* Added a command to reset and load the Matchbox engine and load the current IG package.

## 0.1.0 (2024-07-24)

* Update syntax color, add snippets and update package to detect fml file

## 0.0.1 (2024-05-31)

* Color the syntax of .fml files, based on [healexsystems/MappingLanguageExtension](https://github.com/healexsystems/MappingLanguageExtension).
