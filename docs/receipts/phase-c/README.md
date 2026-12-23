# Phase C: four picture bugs from the phone run

| Report | Finding | Now |
|---|---|---|
| Guns lose their texture after a respawn | **Not reproduced.** Same brightness and shades after five kinds of death, SM4E1 and PAM SGM-148, bright daylight (`gun-before-death.png`, `gun-after-respawn.png`). The guns carry no texture at all, only vertex colours. | Nothing changed. Needs a screenshot with side, class and time of day. |
| Shadows crawl while moving fast | Two causes. A fast vehicle's shadow was drawn only every second or third frame, fell about 20 px behind the hull and jumped back (`shadow-fast-tank-*.png`). Every frame of a zoom changed the shadow map's texel size. | The second shadow map is drawn every frame while a fast vehicle is near. Aim and scope: 8 jumps in 8 frames, now 1. Running, driving and turning were already steady (at most 0.008 % of pixels). |
| Outline round things behind smoke | The smoke layer is half size and was stretched without looking at depth (`smoke-outline-*.png`). | Weighed by depth. Wrong pixels per 10,000 in smoke: near 323, now 149 to 152; far 225, now 137 to 139; hull in front of the smoke 30, now 29. A one-pixel antenna still fades. |
| 3 soldiers LOD 3 = 115k triangles | The overlay counted draw calls, not men: 161 men in 3 calls, 261 triangles a man (200 to 850). Not bloated. | The overlay's "models" column shows the men. |

Shader programs 150 after loading and at the end; textures unchanged. Checks: `tools/shadow-crawl-test.mjs`, `tools/smoke-edge-test.mjs`.
