const { createBullBoard } = require('@bull-board/api');
const { BullAdapter } = require('@bull-board/api/bullAdapter');
const { ExpressAdapter } = require('@bull-board/express');

class DashboardSetup {
    constructor(queues) {
        this.serverAdapter = new ExpressAdapter();
        this.serverAdapter.setBasePath('/admin/queues');

        createBullBoard({
            queues: queues.map(queue => new BullAdapter(queue)),
            serverAdapter: this.serverAdapter,
        });
    }

    getRouter() {
        return this.serverAdapter.getRouter();
    }
}

module.exports = { DashboardSetup };
