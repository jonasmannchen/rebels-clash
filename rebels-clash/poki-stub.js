/*
 * Local stand-in for the Poki SDK.
 * The game only calls it for ads and loading progress. All calls resolve
 * immediately, so the game runs offline and without the Poki platform.
 */
(function () {
    function noop() {}
    function resolved(value) {
        return Promise.resolve(value);
    }

    window.PokiSDK = {
        init: function () { return resolved(); },
        initWithVideoHB: function () { return resolved(); },
        commercialBreak: function () { return resolved(); },
        // No ads offline: reward the player right away (unlocks the jetpack).
        rewardedBreak: function () { return resolved(true); },
        displayAd: noop,
        destroyAd: noop,
        getLeaderboard: function () { return resolved([]); },
        getSharableURL: function () { return resolved(''); },
        getURLParam: function () { return ''; },
        setDebug: noop,
        gameLoadingStart: noop,
        gameLoadingProgress: noop,
        gameLoadingFinished: noop,
        gameInteractive: noop,
        gameplayStart: noop,
        gameplayStop: noop,
        roundStart: noop,
        roundEnd: noop,
        happyTime: noop,
        muteAd: noop,
        setPlayerAge: noop,
        togglePlayerAdvertisingConsent: noop,
        sendHighscore: noop,
        logError: noop,
        customEvent: noop
    };
})();
