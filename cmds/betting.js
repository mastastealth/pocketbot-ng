const BET_PREFIX = "pbvs";
const BET_WINDOW = 2 * 60 * 1000;
const RESOLVE_WINDOW = 30 * 60 * 1000;

module.exports = (bot) => {
  const { vars: x, fb } = bot.PB;

  // Active matches are kept in memory. They only live for a few minutes.
  const matches = new Map();
  const pendingBets = new Set();

  const wip = (n) => `**${n}** ${x.emojis.wip}`;
  const mention = (id) => `<@${id}>`;
  const truncate = (txt, len) =>
    txt.length > len ? `${txt.slice(0, len - 3)}...` : txt;

  function nameOf(id) {
    const member = bot.guilds?.get?.(x.chan)?.members?.get?.(id);
    return member?.username || bot.users?.get?.(id)?.username || "player";
  }

  function newMatchId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }

  function sideName(match, side) {
    return side === "a" ? nameOf(match.initiatorId) : nameOf(match.opponentId);
  }

  function betTotal(match, side = null) {
    let total = 0;
    for (const bet of match.bets.values()) {
      if (!side || bet.side === side) total += bet.amount;
    }
    return total;
  }

  function oddsString(match, side) {
    const total = betTotal(match);
    const pool = betTotal(match, side);

    return pool ? `${(total / pool).toFixed(2)}x` : "no bets";
  }

  function betList(match, side) {
    const rows = [];

    for (const [userId, bet] of match.bets) {
      if (bet.side === side) {
        rows.push(`${mention(userId)} - ${wip(bet.amount)}`);
      }
    }

    return truncate(rows.join("\n") || "_No bets_", 950);
  }

  function betField(match, side) {
    const userId = side === "a" ? match.initiatorId : match.opponentId;
    const value = `${mention(userId)}\n${betList(match, side)}\n**Pool:** ${wip(
      betTotal(match, side)
    )}`;

    return {
      name: `Bets on ${nameOf(userId)} (${oddsString(match, side)})`,
      value: truncate(value, 1024),
      inline: true,
    };
  }

  function reportText(match, userId) {
    const claim = match.reports.get(userId);

    if (!claim) return "waiting...";
    return claim === "won" ? "says they won" : "says they lost";
  }

  function betButtons(match) {
    return [
      {
        type: 2,
        style: 1,
        label: truncate(`Bet on ${sideName(match, "a")}`, 80),
        custom_id: `${BET_PREFIX}:bet:${match.id}:a`,
      },
      {
        type: 2,
        style: 2,
        label: truncate(`Bet on ${sideName(match, "b")}`, 80),
        custom_id: `${BET_PREFIX}:bet:${match.id}:b`,
      },
    ];
  }

  function reportButtons(match, current) {
    return [
      {
        type: 2,
        style: 3,
        label: "I won",
        custom_id: `${BET_PREFIX}:report:${match.id}:won`,
        disabled: current === "won",
      },
      {
        type: 2,
        style: 4,
        label: "I lost",
        custom_id: `${BET_PREFIX}:report:${match.id}:lost`,
        disabled: current === "lost",
      },
    ];
  }

  function openPayload(match) {
    const a = mention(match.initiatorId);
    const b = mention(match.opponentId);
    const closeTs = Math.floor(match.closesAt / 1000);

    return {
      content: `:crossed_swords: ${a} has challenged ${b}!\n\n**Place your bets!** Click the button below to wager ${x.emojis.wip} on who will win. Betting closes <t:${closeTs}:R> (<t:${closeTs}:T>). Anyone except the two players can bet, and your max wager is your current WIP balance.`,
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 1,
              label: "Place a bet",
              custom_id: `${BET_PREFIX}:betmenu:${match.id}`,
            },
          ],
        },
      ],
    };
  }

  function closedPayload(match) {
    const a = mention(match.initiatorId);
    const b = mention(match.opponentId);
    const total = betTotal(match);

    return {
      content: `:crossed_swords: ${a} vs ${b} - **betting is closed!**\nTotal pool: ${wip(
        total
      )}. ${a} and ${b}, **both of you** must report the result using the **Report result** button below.`,
      embed: {
        title: "Betting closed",
        color: 5793266,
        description:
          "Odds are parimutuel: the winning side splits the losing side's pool.",
        fields: [
          betField(match, "a"),
          betField(match, "b"),
          {
            name: "Reports",
            value: `${a}: ${reportText(match, match.initiatorId)}\n${b}: ${reportText(
              match,
              match.opponentId
            )}`,
          },
        ],
      },
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 1,
              label: "Report result",
              custom_id: `${BET_PREFIX}:reportmenu:${match.id}`,
            },
          ],
        },
      ],
    };
  }

  function refundPayload(match, title, content) {
    const rows = [];

    for (const [userId, bet] of match.bets) {
      rows.push(`${mention(userId)} - ${wip(bet.amount)} refunded`);
    }

    return {
      content,
      embed: {
        title,
        color: 16705372,
        description: truncate(rows.join("\n") || "No bets were placed.", 4096),
      },
      components: [],
    };
  }

  function resultPayload(match, winnerSide, payouts) {
    const winnerId =
      winnerSide === "a" ? match.initiatorId : match.opponentId;
    const loserId = winnerSide === "a" ? match.opponentId : match.initiatorId;
    const rows = [];

    for (const [userId, bet] of match.bets) {
      if (bet.side === winnerSide) {
        const payout = payouts.get(userId) || bet.amount;
        rows.push(
          `${mention(userId)} won ${wip(payout)} (staked ${bet.amount})`
        );
      } else {
        rows.push(`${mention(userId)} lost ${wip(bet.amount)}`);
      }
    }

    return {
      content: `:tada: ${mention(winnerId)} won the match against ${mention(
        loserId
      )}!`,
      embed: {
        title: "Match result",
        color: winnerSide === "a" ? 5763719 : 15548997,
        description: truncate(
          rows.join("\n") || "No bets were placed.",
          4096
        ),
        fields: [
          {
            name: "Winning side",
            value: `${mention(winnerId)} (${nameOf(winnerId)})`,
          },
        ],
      },
      components: [],
    };
  }

  async function closeBetting(match) {
    if (match.status !== "open") return;

    match.status = "closed";
    match.expireTimer = setTimeout(() => {
      expireMatch(match).catch((e) => console.error(e));
    }, RESOLVE_WINDOW);

    try {
      await bot.editMessage(
        match.channelId,
        match.messageId,
        closedPayload(match)
      );
    } catch (e) {
      console.error("Failed to close VS betting message", e);
    }
  }

  async function refundAll(match) {
    for (const [userId, bet] of match.bets) {
      try {
        await fb.setProp(userId, "currency", bet.amount);
      } catch (e) {
        console.error(`Failed to refund VS bet for ${userId}`, e);
      }
    }
  }

  async function settle(match, winnerSide) {
    if (match.status === "finished") return { alreadySettled: true };

    match.status = "finished";
    clearTimeout(match.expireTimer);

    const total = betTotal(match);
    const winningPool = betTotal(match, winnerSide);
    const losingPool = total - winningPool;

    if (winningPool === 0) {
      await refundAll(match);

      const noBets = match.bets.size === 0;

      try {
        await bot.editMessage(
          match.channelId,
          match.messageId,
          refundPayload(
            match,
            noBets ? "Match result" : "All wagers refunded",
            noBets
              ? "No bets were placed on this match."
              : "No one bet on the winning side, so every wager was refunded."
          )
        );
      } catch (e) {
        console.error("Failed to update VS refund message", e);
      }

      matches.delete(match.id);
      return { refunded: !noBets, noBets };
    }

    const winners = [];

    for (const [userId, bet] of match.bets) {
      if (bet.side !== winnerSide) continue;

      const payout =
        bet.amount + Math.floor((bet.amount * losingPool) / winningPool);

      winners.push({ userId, amount: bet.amount, payout });
    }

    // Any rounding remainder goes to the largest winning wager.
    winners.sort((a, b) => b.amount - a.amount);
    const payouts = new Map();
    let distributed = 0;

    for (const winner of winners) {
      payouts.set(winner.userId, winner.payout);
      distributed += winner.payout;
    }

    if (winners.length && distributed < total) {
      const remainder = total - distributed;
      const first = winners[0];
      payouts.set(first.userId, payouts.get(first.userId) + remainder);
    }

    for (const [userId, payout] of payouts) {
      try {
        await fb.setProp(userId, "currency", payout);
      } catch (e) {
        console.error(`Failed to pay out VS bet for ${userId}`, e);
      }
    }

    try {
      await bot.editMessage(
        match.channelId,
        match.messageId,
        resultPayload(match, winnerSide, payouts)
      );
    } catch (e) {
      console.error("Failed to update VS result message", e);
    }

    matches.delete(match.id);
    return { refunded: false };
  }

  async function expireMatch(match) {
    if (match.status !== "closed") return;

    match.status = "finished";
    await refundAll(match);

    try {
      await bot.editMessage(
        match.channelId,
        match.messageId,
        refundPayload(
          match,
          "Match expired",
          "No result was reported in time, so every wager was refunded."
        )
      );
    } catch (e) {
      console.error("Failed to update expired VS message", e);
    }

    matches.delete(match.id);
  }

  function modalValue(data) {
    for (const row of data.components || []) {
      for (const component of row.components || []) {
        if (component.type === 4) return component.value;
      }
    }

    return null;
  }

  async function bettorCheck(action, match) {
    const userId = action.member?.id;

    if (match.status !== "open" || Date.now() >= match.closesAt) {
      await action.createMessage({
        content: "Betting for this match has closed.",
        flags: 64,
      });
      return null;
    }

    if (userId === match.initiatorId || userId === match.opponentId) {
      await action.createMessage({
        content: "The two players can't bet on their own match.",
        flags: 64,
      });
      return null;
    }

    const existing = match.bets.get(userId);

    if (existing) {
      await action.createMessage({
        content: `You already bet ${wip(existing.amount)} on ${mention(
          existing.side === "a" ? match.initiatorId : match.opponentId
        )}. One bet per person.`,
        flags: 64,
      });
      return null;
    }

    if (!fb.db) {
      await action.createMessage({
        content: "The WIP ledger is offline right now, so betting is unavailable.",
        flags: 64,
      });
      return null;
    }

    let balance;

    try {
      balance = (await fb.getProp(userId, "currency")) || 0;
    } catch (e) {
      console.error("Failed to read VS bettor balance", e);
      await action.createMessage({
        content: "I couldn't read your WIP balance. Try again in a moment.",
        flags: 64,
      });
      return null;
    }

    if (balance <= 0) {
      await action.createMessage({
        content: `You don't have any ${x.emojis.wip} to bet.`,
        flags: 64,
      });
      return null;
    }

    return { userId, balance };
  }

  async function handleBetMenu(action, match) {
    const check = await bettorCheck(action, match);

    if (!check) return;

    return action.createMessage({
      content: `Who do you think will win? Your max wager is ${wip(
        check.balance
      )}.`,
      components: [
        {
          type: 1,
          components: betButtons(match),
        },
      ],
      flags: 64,
    });
  }

  async function handleBet(action, match, side) {
    const check = await bettorCheck(action, match);

    if (!check) return;

    return action.createModal({
      title: truncate(`Bet on ${sideName(match, side)}`, 45),
      custom_id: `${BET_PREFIX}:modal:${match.id}:${side}`,
      components: [
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: "amount",
              label: truncate(`Wager (max ${check.balance} WIP)`, 45),
              style: 1,
              min_length: 1,
              max_length: 9,
              placeholder: `1 - ${check.balance}`,
              required: true,
            },
          ],
        },
      ],
    });
  }

  async function handleModal(action) {
    const [, , matchId, side] = action.data.custom_id.split(":");
    const match = matches.get(matchId);
    const userId = action.member?.id;

    if (!match) {
      return action.createMessage({
        content: "This bet no longer exists.",
        flags: 64,
      });
    }

    if (match.status !== "open" || Date.now() >= match.closesAt) {
      return action.createMessage({
        content: "Betting for this match has closed.",
        flags: 64,
      });
    }

    if (userId === match.initiatorId || userId === match.opponentId) {
      return action.createMessage({
        content: "The two players can't bet on their own match.",
        flags: 64,
      });
    }

    if (match.bets.has(userId)) {
      return action.createMessage({
        content: "You already placed a bet on this match. One bet per person.",
        flags: 64,
      });
    }

    const raw = modalValue(action.data);
    const amount = Number.parseInt(raw, 10);

    if (!/^\d+$/.test((raw || "").trim()) || amount <= 0) {
      return action.createMessage({
        content: "Please enter a whole number of WIP.",
        flags: 64,
      });
    }

    if (pendingBets.has(userId)) {
      return action.createMessage({
        content: "Hold on, I'm still processing your last bet.",
        flags: 64,
      });
    }

    pendingBets.add(userId);

    try {
      const balance = (await fb.getProp(userId, "currency")) || 0;

      if (amount > balance) {
        return action.createMessage({
          content: `You only have ${wip(balance)}, so you can't bet ${wip(
            amount
          )}.`,
          flags: 64,
        });
      }

      if (match.status !== "open" || Date.now() >= match.closesAt) {
        return action.createMessage({
          content: "Betting for this match has closed.",
          flags: 64,
        });
      }

      await fb.setProp(userId, "currency", -amount);

      // The timer may have closed betting while we were talking to Firebase.
      if (match.status !== "open" || Date.now() >= match.closesAt) {
        await fb.setProp(userId, "currency", amount);
        return action.createMessage({
          content: "Betting closed before your bet landed. Your WIP was refunded.",
          flags: 64,
        });
      }

      match.bets.set(userId, { amount, side });

      const success = `Bet placed: ${wip(amount)} on ${mention(
        side === "a" ? match.initiatorId : match.opponentId
      )} to win. Good luck!`;

      try {
        return await action.editParent({ content: success, components: [] });
      } catch (e) {
        console.error("Failed to update VS bet menu", e);
        if (action.acknowledged) {
          return action.createFollowup({ content: success, flags: 64 });
        }
        return action.createMessage({ content: success, flags: 64 });
      }
    } catch (e) {
      console.error("Failed to place VS bet", e);
      return action.createMessage({
        content:
          "Something went wrong placing your bet. Check your WIP balance before trying again.",
        flags: 64,
      });
    } finally {
      pendingBets.delete(userId);
    }
  }

  async function handleReportMenu(action, match) {
    const userId = action.member?.id;
    const isInitiator = userId === match.initiatorId;
    const isOpponent = userId === match.opponentId;

    if (!isInitiator && !isOpponent) {
      return action.createMessage({
        content: "Only the two players in this match can report the result.",
        flags: 64,
      });
    }

    if (match.status === "open") {
      return action.createMessage({
        content: "Betting is still open. Wait for the timer to finish.",
        flags: 64,
      });
    }

    if (match.status !== "closed") {
      return action.createMessage({
        content: "This match has already been settled.",
        flags: 64,
      });
    }

    const current = match.reports.get(userId);

    return action.createMessage({
      content: current
        ? `You currently reported **I ${current}**. Pick the other option to change it.`
        : "How did the match go?",
      components: [
        {
          type: 1,
          components: reportButtons(match, current),
        },
      ],
      flags: 64,
    });
  }

  async function handleReport(action, match, claim) {
    const userId = action.member?.id;
    const isInitiator = userId === match.initiatorId;
    const isOpponent = userId === match.opponentId;

    if (!isInitiator && !isOpponent) {
      return action.createMessage({
        content: "Only the two players in this match can report the result.",
        flags: 64,
      });
    }

    if (match.status === "open") {
      return action.createMessage({
        content: "Betting is still open. Wait for the timer to finish.",
        flags: 64,
      });
    }

    if (match.status !== "closed") {
      return action.createMessage({
        content: "This match has already been settled.",
        flags: 64,
      });
    }

    const previous = match.reports.get(userId);

    if (previous === claim) {
      return action.editParent({
        content: `You already reported **I ${claim}**.`,
        components: [],
      });
    }

    match.reports.set(userId, claim);

    const initiatorClaim = match.reports.get(match.initiatorId);
    const opponentClaim = match.reports.get(match.opponentId);
    const otherId = isInitiator ? match.opponentId : match.initiatorId;
    let winnerSide = null;

    if (initiatorClaim === "won" && opponentClaim === "lost") {
      winnerSide = "a";
    } else if (initiatorClaim === "lost" && opponentClaim === "won") {
      winnerSide = "b";
    }

    if (!winnerSide) {
      const bothReported = initiatorClaim && opponentClaim;
      const content = bothReported
        ? "You both reported the same result for yourselves. Only one of you can win, so please agree and report again."
        : `Report recorded. Waiting for ${mention(otherId)} to report.`;

      await action.editParent({ content, components: [] });

      try {
        await bot.editMessage(
          match.channelId,
          match.messageId,
          closedPayload(match)
        );
      } catch (e) {
        console.error("Failed to update VS reports", e);
      }

      return;
    }

    await action.editParent({
      content: "Both players agree. Settling payouts...",
      components: [],
    });

    const result = await settle(match, winnerSide);

    if (result.alreadySettled) {
      return action.createFollowup({
        content: "This match was already settled.",
        flags: 64,
      });
    }

    let content = "Both players agree. Payouts have been sent!";

    if (result.refunded) {
      content = "Both players agree. No winning bets, so every wager was refunded.";
    } else if (result.noBets) {
      content = "Both players agree. No bets were placed on this match.";
    }

    return action.createFollowup({ content, flags: 64 });
  }

  async function handleComponent(action) {
    const [, kind, matchId, side] = action.data.custom_id.split(":");
    const match = matches.get(matchId);

    if (!match) {
      return action.createMessage({
        content: "This bet no longer exists.",
        flags: 64,
      });
    }

    if (kind === "betmenu") return handleBetMenu(action, match);
    if (kind === "bet") return handleBet(action, match, side);
    if (kind === "reportmenu") return handleReportMenu(action, match);
    if (kind === "report") return handleReport(action, match, side);
  }

  bot.PB.interactions.components[BET_PREFIX] = handleComponent;
  bot.PB.interactions.modals[BET_PREFIX] = handleModal;

  bot.PB.slashCmds.push({
    info: {
      name: "vs",
      description: "Challenge another player and let the channel bet WIP on it",
      options: [
        {
          name: "user",
          description: "Who are you playing against?",
          type: 6,
          required: true,
        },
      ],
    },
    async cmd(action) {
      const initiatorId = action.member?.id;
      const opponentId = action.data.options[0].value;

      if (!fb.db) {
        return action.createMessage(
          "The WIP ledger is offline right now, so betting is unavailable."
        );
      }

      if (opponentId === initiatorId) {
        return action.createMessage(
          "You can't play yourself. Pick an actual opponent."
        );
      }

      if (opponentId === bot.user?.id) {
        return action.createMessage(
          "I'd love to, but I'm too busy keeping the books."
        );
      }

      const opponent = bot.guilds?.get?.(x.chan)?.members?.get?.(opponentId);

      if (!opponent) {
        return action.createMessage(
          "I couldn't find that user in this server."
        );
      }

      if (opponent.bot) {
        return action.createMessage(
          "Bots don't play Tooth and Tail. Pick a human opponent."
        );
      }

      for (const match of matches.values()) {
        const samePlayers =
          (match.initiatorId === initiatorId &&
            match.opponentId === opponentId) ||
          (match.initiatorId === opponentId &&
            match.opponentId === initiatorId);

        if (samePlayers && match.status !== "finished") {
          return action.createMessage(
            "There's already a match between you two in progress."
          );
        }
      }

      const match = {
        id: newMatchId(),
        channelId: action.channel.id,
        messageId: null,
        initiatorId,
        opponentId,
        status: "open",
        closesAt: Date.now() + BET_WINDOW,
        bets: new Map(),
        reports: new Map(),
        timer: null,
        expireTimer: null,
      };

      matches.set(match.id, match);

      await action.createMessage(openPayload(match));

      const board = await action.getOriginalMessage();

      if (!board?.id) {
        matches.delete(match.id);
        return console.error("Could not get the VS betting message ID.");
      }

      match.messageId = board.id;
      match.timer = setTimeout(() => {
        closeBetting(match).catch((e) => console.error(e));
      }, BET_WINDOW);
    },
  });

  return {
    register() {
      console.info("Registered VS betting commands.");
    },
  };
};
