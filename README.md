# **hopture**

<p align="center"><img src="assets/logo.svg" width="120" alt="Hopture logo" /></p>

**Hopture** is an original abstract board game inspired by **checkers & chess**. It is played on a board of 51 tiles shaped like two camps joined by a bridge. Each side has **4 crew pieces** and **2 cannons**. Pieces step and hop diagonally and capture by jumping over enemies, while the cannons get pushed around and can each fire once per game.

> Play it now: **https://osnailcyargta-ctrl.github.io/hopture/**

**Rule 1:**
**Movement** - A piece **steps** one tile diagonally onto an empty tile, or it **hops**: jumping diagonally over any adjacent piece (yours or the enemy's) and landing on the empty tile directly beyond it. Hopping over your own piece is just movement - nothing is captured. The three **bridge tiles** across the middle of the board are linked sideways, letting pieces cross between the two halves. cannon can only move at the bridge or the hatched corner, for alternative cannon movement you can push your cannon with your other piece forward, backward, up, or down, but you cannot push your enemy's cannon. If the tile ahead is blocked you can also pull instead: step one tile back along the shared row or column and your cannon follows into your tile, so the cannon never has to stay stuck.

**Rule 2:**
**Capture** - Jump over an **adjacent enemy piece** in any of the 8 directions and land on the empty tile right behind it: the enemy piece is **captured** and removed from the board. Crew pieces cannot capture cannons. cannon can only capture every one's piece infront of it, it can be your own piece or enemy's piece.

**Rule 3:**
**Stalemate Condition** - A counter runs from the very first turn and resets every time a capture happens. If **50 turns** pass without any capture, the game ends in a draw.

**Rule 4:**
**Hatched Corner** - Each side owns one **hatched corner tile**. Only the owner may land on their tile. The turn you land on it, you get one **mandatory bonus step** - White moves straight left or down, Black straight right or up. It cannot be skipped.

**Modes & Rating**
Play hotseat, vs Bot (Easy 100 / Medium 250 / Hard 500) or with one of four coaches: **Nara (120)**, **Arka (250)**, **Vega (450)** and **Archangle (800)** - Archangle is the strongest, thinks the longest, speaks in Morse code and announces his prediction of your next move; his avatar has a human body with a biblically accurate angel head - a golden ring of eyes with wings. Your own **Elo rating** is real: it **starts at 100**, updates after every rated game (K=32) and is saved in localStorage - bots and coaches scale from 100 upward.

**Extras**
Cannon shots get a full tracer-explosion VFX with board shake, pushes kick up dust, bonus steps burst with sparkles, and right-click drag draws chess.com-style arrows on the board.

**Win Condition**
**Capture all four enemy crew pieces.** Cannons never count toward the win. (If a player has no legal move, they pass; two passes in a row also end the game as a draw.)
