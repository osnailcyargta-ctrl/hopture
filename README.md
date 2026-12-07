# **hopture**

<p align="center"><img src="assets/logo.svg" width="120" alt="Hopture logo" /></p>

**Hopture** is an original abstract board game inspired by **checkers & chess**. It is played on a board of 51 tiles shaped like two camps joined by a bridge. Each side has **4 crew pieces** and **2 cannons**. Pieces step and hop diagonally and capture by jumping over enemies, while the cannons get pushed around and can each fire once per game.

> Play it now: **https://osnailcyargta-ctrl.github.io/hopture/**

**Rule 1:**
**Movement** - On your turn, move one of your pieces. A piece **steps** one tile diagonally onto an empty tile, or it **hops**: jumping diagonally over any adjacent piece (yours or the enemy's) and landing on the empty tile directly beyond it. Hopping over your own piece is just movement - nothing is captured. The three **bridge tiles** across the middle of the board are linked sideways, letting pieces cross between the two halves.

The **cannon** cannot move normally. It only moves by itself while it stands on a **hatched tile or on the bridge**, where it moves like a normal piece. Anywhere else its movement is being **pushed**: your crew piece standing directly beside it in the same row or column (never diagonal) shoves it one tile and steps into its tile. Pushing works up, down, left and right. Landing the cannon on its **own hatched corner** - by push or by its own step - earns the **BONUS MOVE in that same turn**: the same fixed bonus step every piece gets (**White straight left or down, Black straight right or up**), so the turn is simply two moves.

**Rule 2:**
**Hop Capture** - Jump over an **adjacent enemy piece** in any of the 8 directions and land on the empty tile right behind it: the enemy piece is **captured** and removed from the board. Crew pieces cannot capture cannons. A cannon that is allowed to move captures the same way, and it can capture other cannons.

**Rule 3:**
**Stalemate Condition** - A counter runs from the very first turn and resets every time a capture happens. If **50 turns** pass without any capture, the game ends in a draw.

**Rule 4:**
**Special Corner** - Each side owns one **hatched corner tile**. Only the owner may land on their tile. The turn you land on it, you get one **mandatory bonus step** - White moves straight left or down, Black straight right or up. It cannot be skipped.

**Rule 5:**
**Cannon Fire** - Each cannon can **fire once per game**, straight ahead only - White fires to the right, Black fires to the left. To fire, **drag the cannon and drop it on the exact tile where the target piece stands** - dropping it anywhere else (backward, upward, a short drag, or back on itself) never fires. The **first piece in its path is hit**, whoever it belongs to - even your own crew, which goes into your kill counter - and the shot also destroys other cannons. After firing, the cannon stays where it stands and cannot fire again.

**Rule 6:**
**Long Hop (Alternative Movement)** - Instead of the normal hop, a piece may make **one single hop** along a straight diagonal line over **two enemy pieces**, landing on the empty tile directly behind the second one. It is one hop, not two hops in a row, and **nothing is captured** - the two enemy pieces are only jumped over. A cannon that is allowed to move can use it too.

**Modes & Rating**
Play hotseat, vs Bot (Easy 100 / Medium 250 / Hard 500) or with one of four coaches: **Nara (120)**, **Arka (250)**, **Vega (450)** and **Archangle (800)** - Archangle is the strongest, thinks the longest, speaks in Morse code and announces his prediction of your next move; his avatar has a human body with a biblically accurate angel head - a golden ring of eyes with wings. Your own **Elo rating** is real: it **starts at 100**, updates after every rated game (K=32) and is saved in localStorage - bots and coaches scale from 100 upward.

**Extras**
Cannon shots get a full tracer-explosion VFX with board shake, pushes kick up dust, bonus steps burst with sparkles, and right-click drag draws chess.com-style arrows on the board.

**Win Condition**
**Capture all four enemy crew pieces.** Cannons never count toward the win. (If a player has no legal move, they pass; two passes in a row also end the game as a draw.)
