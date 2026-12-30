package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import ch.ahdis.matchbox.engine.cli.VersionUtil;
import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.EngineSession;
import fr.aphp.mapbuilder.core.PackageLoad;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.packages.PackageSource;
import java.util.List;
import java.util.concurrent.locks.ReentrantLock;

/**
 * The one owner of the engine. Every engine operation runs under one exclusive lock: parsing writes to the engine too,
 * so a read/write lock would not do (ADR 0011). The lock is reentrant, so an operation may call another one.
 */
public class EngineHolder implements Engine {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(EngineHolder.class);

    private final EngineFactory factory;
    private final PackageLoader packages;
    private final ReentrantLock lock = new ReentrantLock();

    // Written and read under the lock only
    private MatchboxEngine engine;

    private volatile boolean ready;

    public EngineHolder(EngineFactory factory, PackageSource source) {
        this.factory = factory;
        this.packages = new PackageLoader(source);
        this.engine = factory.newEngine();
    }

    /** Runs the operation on the engine, alone: any other engine operation waits for it to end. */
    public <T, E extends Exception> T withEngine(EngineOperation<T, E> operation) throws E {
        lock.lock();
        try {
            return operation.apply(engine);
        } finally {
            lock.unlock();
        }
    }

    /** The lock is reentrant: a thread closes its session before it opens another one or loads a package. */
    @Override
    public EngineSession open() {
        Hold hold = hold();
        return new MatchboxSession(engine, hold);
    }

    /**
     * Keeps the engine for a sequence of operations, until the hold is closed: no other thread's operation runs between
     * them, and they all see the same engine. Use it in a try-with-resources.
     */
    public Hold hold() {
        lock.lock();
        return lock::unlock;
    }

    /** The lock taken by {@link #hold()}: closing it, once, lets the other operations in. */
    @FunctionalInterface
    public interface Hold extends AutoCloseable {
        @Override
        void close();
    }

    /**
     * Builds a new engine, loads the IG package and its dependencies into it (ADR 0009), then swaps it in. A failed
     * load leaves the previous engine in place.
     */
    @Override
    public PackageLoad loadPackage(String packagePath) throws PackageUnloadableError {
        return withEngine(current -> {
            MatchboxEngine next = factory.newEngine();
            PackageLoad load = packages.load(next, packagePath);
            engine = next;
            return load;
        });
    }

    /**
     * Startup (-ig): loads each IG into the current engine, then marks the engine ready, even when an IG failed. A
     * package that cannot be loaded is logged, and the server still starts. The lock is held for the whole load, so no
     * other operation runs between two IGs.
     */
    public void loadAtStartup(List<String> igs) {
        lock.lock();
        try {
            log.info("Initializing Packages. Memory Info: {}", VersionUtil.getMemory());
            if (igs.isEmpty()) {
                log.warn("No implementation guides found in parameters.");
            }
            for (String ig : igs) {
                try {
                    PackageLoad load = packages.load(engine, ig);
                    log.info("Packages loaded: {}, missing: {}", load.loaded(), load.missing());
                } catch (PackageUnloadableError e) {
                    log.error("Error loading package. IG path: {}", ig, e);
                }
            }
        } finally {
            ready = true;
            lock.unlock();
        }
    }

    /** Whether the startup load has ended. */
    public boolean isReady() {
        return ready;
    }
}
