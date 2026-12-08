package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import ch.ahdis.matchbox.engine.cli.VersionUtil;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.packages.PackageLoad;
import fr.aphp.mapbuilder.packages.PackageLoader;
import fr.aphp.mapbuilder.packages.PackageSource;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.locks.ReentrantLock;

/**
 * The one owner of the engine. Every engine operation runs under one exclusive lock: parsing writes to the engine too,
 * so a read/write lock would not do (ADR 0011). The lock is reentrant, so an operation may call another one.
 */
public class EngineHolder {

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

    /**
     * Builds a new engine, loads the IG package and its dependencies into it (ADR 0009), then swaps it in. A failed
     * load leaves the previous engine in place.
     */
    public PackageLoad replace(String packagePath) throws PackageUnloadableError {
        return withEngine(current -> {
            MatchboxEngine next = factory.newEngine();
            PackageLoad load = packages.load(next, packagePath);
            engine = next;
            return load;
        });
    }

    /**
     * Startup (-ig): loads each IG into the current engine, then marks the engine ready, even when an IG failed. A
     * package that cannot be loaded is logged, and the server still starts.
     */
    public void loadAtStartup(String... args) {
        try {
            List<String> igs = getIgs(args);
            log.info("Initializing Packages. Memory Info: {}", VersionUtil.getMemory());
            if (igs.isEmpty()) {
                log.warn("No implementation guides found in parameters.");
            }
            for (String ig : igs) {
                try {
                    PackageLoad load = withEngine(current -> packages.load(current, ig));
                    log.info("Packages loaded: {}, missing: {}", load.loaded(), load.missing());
                } catch (PackageUnloadableError e) {
                    log.error("Error loading package. IG path: {}", ig, e);
                }
            }
        } finally {
            ready = true;
        }
    }

    // The values that follow each -ig
    static List<String> getIgs(String[] args) {
        List<String> igs = new ArrayList<>();
        for (int i = 0; i < args.length; i++) {
            if ("-ig".equals(args[i])) {
                if (i + 1 < args.length) {
                    igs.add(args[++i]);
                } else {
                    log.warn("Argument '-ig' provided without a value.");
                }
            }
        }
        return igs;
    }

    /** Whether the startup load has ended. */
    public boolean isReady() {
        return ready;
    }
}
