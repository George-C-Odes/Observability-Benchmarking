package io.github.georgecodes.benchmarking.quarkus.nativebuild;

import java.lang.classfile.AccessFlags;
import java.lang.classfile.ClassBuilder;
import java.lang.classfile.ClassFile;
import java.lang.classfile.ClassModel;
import java.lang.classfile.ClassTransform;
import java.lang.classfile.FieldModel;
import java.lang.classfile.MethodModel;
import java.lang.constant.ClassDesc;
import java.lang.constant.ConstantDescs;
import java.lang.constant.MethodTypeDesc;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.lang.reflect.AccessFlag;
import java.security.ProtectionDomain;
import java.util.Set;

/**
 * Native-image builder JVM agent that backports the bootstrap include-list API Quarkus 4 needs.
 *
 * <p>Quarkus 4 generates a native-image {@code Feature} that calls
 * {@code FeatureImpl.DuringSetupAccessImpl#registerBuildTimeIndyIncludeList(Executable)} and
 * {@code #registerBuildTimeCondyIncludeList(Executable)} on GraalVM 25.0.4 or newer. Mandrel ships
 * those methods, while Oracle GraalVM 25.0.x does not, so the build fails with
 * {@link NoSuchMethodError}. Oracle GraalVM keeps the same allow lists as immutable
 * {@code final} sets in {@code com.oracle.svm.core.bootstrap.BootstrapMethodConfiguration}.
 *
 * <p>This agent patches two builder classes while they load, mirroring Mandrel's implementation:
 * <ol>
 *   <li>{@code BootstrapMethodConfiguration}: the two allow-list fields become non-final
 *       {@code volatile}, and {@code addBuildTimeIndy}/{@code addBuildTimeCondy} replace the set
 *       with an immutable copy that includes the new executable.</li>
 *   <li>{@code FeatureImpl$DuringSetupAccessImpl}: adds the two {@code register...IncludeList}
 *       methods, which delegate to {@code BootstrapMethodConfiguration.singleton()}.</li>
 * </ol>
 *
 * <p>Each patch is skipped when the target class already declares the method, so the agent is a
 * no-op on Mandrel or on an Oracle GraalVM release that ships the API. The agent runs only in the
 * image builder JVM and never becomes part of the native executable.
 */
public final class BootstrapIncludeListAgent {

    /** Log prefix used for every agent message. */
    private static final String LOG_PREFIX = "[graalvm-bootstrap-agent] ";

    /** Internal name of Oracle GraalVM's bootstrap allow-list holder. */
    private static final String BOOTSTRAP_CONFIG = "com/oracle/svm/core/bootstrap/BootstrapMethodConfiguration";

    /** Internal name of the builder's during-setup access implementation. */
    private static final String SETUP_ACCESS = "com/oracle/svm/hosted/FeatureImpl$DuringSetupAccessImpl";

    /** Allow-list field for invokedynamic bootstrap methods. */
    private static final String INDY_FIELD = "indyBuildTimeAllowList";

    /** Allow-list field for constant-dynamic bootstrap methods. */
    private static final String CONDY_FIELD = "condyBuildTimeAllowList";

    /** Adder for invokedynamic bootstrap methods, as named in Mandrel. */
    private static final String ADD_INDY = "addBuildTimeIndy";

    /** Adder for constant-dynamic bootstrap methods, as named in Mandrel. */
    private static final String ADD_CONDY = "addBuildTimeCondy";

    /** Builder API method Quarkus calls for invokedynamic bootstrap methods. */
    private static final String REGISTER_INDY = "registerBuildTimeIndyIncludeList";

    /** Builder API method Quarkus calls for constant-dynamic bootstrap methods. */
    private static final String REGISTER_CONDY = "registerBuildTimeCondyIncludeList";

    /** Descriptor of the bootstrap configuration class. */
    private static final ClassDesc CD_BOOTSTRAP_CONFIG = ClassDesc.ofInternalName(BOOTSTRAP_CONFIG);

    /** Descriptor of {@link Set}. */
    private static final ClassDesc CD_SET = ClassDesc.of("java.util.Set");

    /** Descriptor of {@link java.util.HashSet}. */
    private static final ClassDesc CD_HASH_SET = ClassDesc.of("java.util.HashSet");

    /** Descriptor of {@link java.util.Collection}. */
    private static final ClassDesc CD_COLLECTION = ClassDesc.of("java.util.Collection");

    /** Descriptor of {@link java.lang.reflect.Executable}. */
    private static final ClassDesc CD_EXECUTABLE = ClassDesc.of("java.lang.reflect.Executable");

    /** Method type {@code (Executable)void}. */
    private static final MethodTypeDesc MTD_EXECUTABLE_VOID =
        MethodTypeDesc.of(ConstantDescs.CD_void, CD_EXECUTABLE);

    private BootstrapIncludeListAgent() {
    }

    /**
     * Registers the class transformer before the image builder loads its classes.
     *
     * @param args agent arguments, unused
     * @param instrumentation instrumentation instance supplied by the JVM
     */
    public static void premain(String args, Instrumentation instrumentation) {
        instrumentation.addTransformer(new IncludeListTransformer());
        log("installed");
    }

    private static void log(String message) {
        System.err.println(LOG_PREFIX + message);
    }

    /**
     * Logs a patch failure with its cause chain and stack frames through {@link #log(String)}.
     * The builder JVM has no logging framework yet when the agent runs, so this stays on stderr.
     */
    private static void logFailure(String className, Throwable failure) {
        log("ERROR: failed to patch " + className + ": " + failure);
        for (Throwable t = failure; t != null; t = t.getCause()) {
            if (t != failure) {
                log("Caused by: " + t);
            }
            for (StackTraceElement frame : t.getStackTrace()) {
                log("    at " + frame);
            }
        }
    }

    private static boolean declaresMethod(ClassModel model, String name) {
        for (MethodModel method : model.methods()) {
            if (method.methodName().equalsString(name)) {
                return true;
            }
        }
        return false;
    }

    private static boolean declaresField(ClassModel model, String name) {
        for (FieldModel field : model.fields()) {
            if (field.fieldName().equalsString(name)) {
                return true;
            }
        }
        return false;
    }

    private static byte[] patchBootstrapConfiguration(byte[] bytes) {
        ClassFile classFile = ClassFile.of();
        ClassModel model = classFile.parse(bytes);
        if (declaresMethod(model, ADD_INDY)) {
            log(BOOTSTRAP_CONFIG + " already declares " + ADD_INDY + "; leaving it unchanged");
            return null;
        }
        if (!declaresField(model, INDY_FIELD) || !declaresField(model, CONDY_FIELD)) {
            log("ERROR: " + BOOTSTRAP_CONFIG + " lacks " + INDY_FIELD + "/" + CONDY_FIELD
                + "; this GraalVM build is not supported by the agent");
            return null;
        }

        ClassTransform unfinalAllowLists = (builder, element) -> {
            if (element instanceof FieldModel field && isAllowListField(field)) {
                builder.withField(field.fieldName(), field.fieldType(), fieldBuilder -> {
                    fieldBuilder.withFlags(AccessFlag.PRIVATE, AccessFlag.VOLATILE);
                    field.forEach(fieldElement -> {
                        if (!(fieldElement instanceof AccessFlags)) {
                            fieldBuilder.with(fieldElement);
                        }
                    });
                });
            } else {
                builder.with(element);
            }
        };
        ClassTransform addAdders = ClassTransform.endHandler(builder -> {
            addAllowListAdder(builder, ADD_INDY, INDY_FIELD);
            addAllowListAdder(builder, ADD_CONDY, CONDY_FIELD);
        });

        byte[] patched = classFile.transformClass(model, unfinalAllowLists.andThen(addAdders));
        log("patched " + BOOTSTRAP_CONFIG + " (+" + ADD_INDY + ", +" + ADD_CONDY + ")");
        return patched;
    }

    private static boolean isAllowListField(FieldModel field) {
        return field.fieldName().equalsString(INDY_FIELD) || field.fieldName().equalsString(CONDY_FIELD);
    }

    /**
     * Adds {@code public synchronized void <name>(Executable e)}, which runs
     * {@code field = Set.copyOf(new HashSet<>(field) + e)}. The copy keeps the set immutable, as in
     * the original class, and readers on analysis threads see the update through the volatile field.
     */
    private static void addAllowListAdder(ClassBuilder builder, String methodName, String fieldName) {
        builder.withMethodBody(methodName, MTD_EXECUTABLE_VOID,
            ClassFile.ACC_PUBLIC | ClassFile.ACC_SYNCHRONIZED,
            code -> code
                .new_(CD_HASH_SET)
                .dup()
                .aload(0)
                .getfield(CD_BOOTSTRAP_CONFIG, fieldName, CD_SET)
                .invokespecial(CD_HASH_SET, ConstantDescs.INIT_NAME,
                    MethodTypeDesc.of(ConstantDescs.CD_void, CD_COLLECTION))
                .astore(2)
                .aload(2)
                .aload(1)
                .invokeinterface(CD_SET, "add",
                    MethodTypeDesc.of(ConstantDescs.CD_boolean, ConstantDescs.CD_Object))
                .pop()
                .aload(0)
                .aload(2)
                .invokestatic(CD_SET, "copyOf", MethodTypeDesc.of(CD_SET, CD_COLLECTION), true)
                .putfield(CD_BOOTSTRAP_CONFIG, fieldName, CD_SET)
                .return_());
    }

    private static byte[] patchSetupAccess(byte[] bytes) {
        ClassFile classFile = ClassFile.of();
        ClassModel model = classFile.parse(bytes);
        if (declaresMethod(model, REGISTER_INDY)) {
            log(SETUP_ACCESS + " already declares " + REGISTER_INDY + "; leaving it unchanged");
            return null;
        }
        byte[] patched = classFile.transformClass(model, ClassTransform.endHandler(builder -> {
            addRegisterDelegate(builder, REGISTER_INDY, ADD_INDY);
            addRegisterDelegate(builder, REGISTER_CONDY, ADD_CONDY);
        }));
        log("patched " + SETUP_ACCESS + " (+" + REGISTER_INDY + ", +" + REGISTER_CONDY + ")");
        return patched;
    }

    /**
     * Adds {@code public void <name>(Executable e)}, which runs
     * {@code BootstrapMethodConfiguration.singleton().<adder>(e)}, matching Mandrel.
     */
    private static void addRegisterDelegate(ClassBuilder builder, String methodName, String adderName) {
        builder.withMethodBody(methodName, MTD_EXECUTABLE_VOID, ClassFile.ACC_PUBLIC,
            code -> code
                .invokestatic(CD_BOOTSTRAP_CONFIG, "singleton", MethodTypeDesc.of(CD_BOOTSTRAP_CONFIG))
                .aload(1)
                .invokevirtual(CD_BOOTSTRAP_CONFIG, adderName, MTD_EXECUTABLE_VOID)
                .return_());
    }

    /** Transformer that patches only the two builder classes and passes every other class through. */
    private static final class IncludeListTransformer implements ClassFileTransformer {

        @Override
        public byte[] transform(ClassLoader loader, String className, Class<?> classBeingRedefined,
                                ProtectionDomain protectionDomain, byte[] classfileBuffer) {
            if (classBeingRedefined != null) {
                return null;
            }
            try {
                if (BOOTSTRAP_CONFIG.equals(className)) {
                    return patchBootstrapConfiguration(classfileBuffer);
                }
                if (SETUP_ACCESS.equals(className)) {
                    return patchSetupAccess(classfileBuffer);
                }
            } catch (RuntimeException | LinkageError e) {
                // The JVM swallows transformer exceptions silently, so report them explicitly.
                logFailure(className, e);
            }
            return null;
        }
    }
}
