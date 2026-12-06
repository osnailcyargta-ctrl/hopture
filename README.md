# **hopture**

<p align="center"><img src="assets/logo.svg" width="120" alt="Hopture logo" /></p>

**Hopture** is an original abstract board game inspired by **checkers & chess**. It is played on a cross-shaped board of 51 tiles shaped like two pirate ships joined by a bridge. Each side commands **4 living crew pieces** plus **2 ship cannons** that are sunk from the very start. Crew pieces slide diagonally, hop over other pieces, and capture by leaping over enemies - while the cannons are shoved into position for one devastating broadside. Easy to learn in one minute, sharp enough to think about for a hundred.

> Play it now: **https://osnailcyargta-ctrl.github.io/hopture/**

**Rule 1:**
**Movement & Hop Movement** - On your turn, move one of your pieces. A piece **steps** one tile diagonally onto an empty tile, or it **hops**: jumping diagonally over any adjacent piece (yours or the enemy's) and landing on the empty tile directly beyond it. Hopping over your own piece is just movement - nothing is captured. The three **bridge tiles** across the middle of the board are linked sideways, letting pieces cross between the two halves.

**Rule 2:**
**Hop Capture** - Jump over an **adjacent enemy piece** in any of the 8 directions and land on the empty tile right behind it: the enemy piece is **captured** and removed from the board. Capturing is optional, but every capture resets the stalemate counter.

**Rule 3:**
**Stalemate Condition** - A counter runs from the very first turn and resets every time a capture happens. If **50 turns** pass without any capture, the game ends in a **draw** - nobody can hide forever.

**Rule 4:**
**Special Corner** - Each side owns one **hatched corner tile** (White: tile **e1**, top-right corner; Black: tile **g9**, bottom-left corner). Only the owner may land on their tile. The turn you land on it, you get one mandatory **bonus step** - White moves straight left or down, Black straight right or up - an extra move to escape or strike. It cannot be skipped.

**Rule 5:**
**Ship Cannons** - Each side starts with two **cannons** on its front column (White: **c1** and **c5**; Black: **i5** and **i9**). Cannons are counted as **dead from the start** - they never count toward the win condition, can never be captured, and their bodies block shots and movement landings. A cannon **cannot move by itself**. A crew piece standing in the **same row or column** as its own cannon (never diagonally) with a clear line between them may **shove** it one tile directly away from the pusher - forward or backward; the pusher stays where it stands. When a cannon is pushed onto the **bridge** or the side's **own hatched corner**, it **comes alive**: it may make one single move like a normal piece - and the moment it leaves those tiles it can never move again. Finally, every cannon can **fire exactly once** per game: an infinite-range shot straight down its own row. The **first piece in the line is hit**, whoever it belongs to - even your own crew - so aim with care. Another cannon body simply blocks the shot.

**Win Condition**
**Eliminate every enemy crew piece.** The first side that captures all **four** living opponent pieces wins the game - the sunk cannons on deck never count. (If a player has no legal move, they pass; two passes in a row also end the game as a draw.)
